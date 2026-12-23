import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useOptionalAuthSync } from "../../components/AuthSyncProvider";
import { Button } from "../../components/Button";
import { GlassThinkingOrbs } from "../../components/GlassThinkingOrbs";
import { ProgressBar, type ProgressSegment } from "../../components/ProgressBar";
import { ShadowingGradeButton } from "../../components/ShadowingGradeButton";
import { sentenceAudioUrl } from "../../content/loader";
import type { Section } from "../../content/types";
import { copy, playbackRateLabel } from "../../copy";
import { ApiError } from "../../lib/auth/types";
import { formatSectionHeadingForBook } from "../../lib/exam";
import { evaluateShadowingAccess } from "../../lib/membership";
import { evaluateShadowingAudio, fetchShadowingStatus } from "../../lib/shadowing/api";
import { evaluateShadowing } from "../../lib/shadowing/evaluate";
import { loadShadowingStore, saveShadowingResult } from "../../lib/shadowing/localStore";
import type { ShadowingEvaluation, ShadowingGrade, ShadowingStore } from "../../lib/shadowing/types";
import { useOptionalMembership } from "../membership/MembershipProvider";

const GRADE_ENCOURAGEMENT: Record<ShadowingGrade, string> = {
  A: "发音很稳！像原声一样 ✨",
  B: "节奏不错～再顺一遍就稳了 🌤️",
  C: "慢慢来～听一遍原音再试试 🎧",
  D: "别急～跟着慢速一起读 🌱",
};
import { PlayIcon } from "../home/icons";
import { PauseIcon } from "../practice/icons";
import { SentenceWave } from "../practice/SentenceWave";
import { Stage } from "../practice/Stage";
import { useSentenceAudio } from "../practice/useSentenceAudio";
import { ShadowingSentence } from "./ShadowingSentence";
import { useRecorder, type RecordingClip } from "./useRecorder";
import styles from "./ShadowingSession.module.css";

export function ShadowingSession({
  bookId,
  bookTitle,
  section,
}: {
  bookId: string;
  bookTitle: string;
  section: Section;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const backTarget = (location.state as { backTo?: string } | null)?.backTo ?? "/";
  const auth = useOptionalAuthSync();
  const membership = useOptionalMembership();
  const sectionKey = `${bookId}:${section.id}`;
  const sentences = section.sentences;

  const [index, setIndex] = useState(0);
  const [hiddenText, setHiddenText] = useState(false);
  const [store, setStore] = useState<ShadowingStore>(() => loadShadowingStore());
  const [evaluation, setEvaluation] = useState<ShadowingEvaluation | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [asrConfigured, setAsrConfigured] = useState<boolean | null>(null);
  const [comparing, setComparing] = useState(false);

  const sentence = sentences[index] ?? null;
  const audioUrl = sentence ? sentenceAudioUrl(bookId, sentence.audio) : null;
  const audio = useSentenceAudio(audioUrl);
  const compareTimerRef = useRef<number | null>(null);
  const compareSawPlayingRef = useRef(false);
  const evalAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchShadowingStatus(controller.signal)
      .then((res) => setAsrConfigured(res.asrConfigured))
      .catch(() => setAsrConfigured(null));
    return () => controller.abort();
  }, []);

  const stopCompare = useCallback(() => {
    if (compareTimerRef.current !== null) {
      window.clearTimeout(compareTimerRef.current);
      compareTimerRef.current = null;
    }
    compareSawPlayingRef.current = false;
    setComparing(false);
  }, []);

  const activeUserId = auth?.user?.id ?? "guest";
  const recorderResetKey = `${sectionKey}:${sentence?.index ?? index}:${activeUserId}`;

  const handleRecorded = useCallback(
    async (clip: RecordingClip) => {
      if (!sentence || clip.resetKey !== recorderResetKey) return;
      const targetSentenceIndex = sentence.index;
      const targetSentenceText = sentence.text;
      const targetUserId = auth?.user?.id ?? null;
      const isSimulated = Boolean(membership?.state.isSimulated);
      evalAbortRef.current?.abort();
      setNotice(null);

      if (!targetUserId && !isSimulated) {
        setNotice("已录好你的跟读，可点击下方按钮与原音交替回放；登录后可开启自动逐词评分。");
        return;
      }

      if (!isSimulated && asrConfigured === false) {
        setNotice("已录好你的跟读，可与原音交替回放；服务端暂未配置语音识别密钥，暂不出评分。");
        return;
      }

      if (membership) {
        const decision = evaluateShadowingAccess(membership.state);
        if (!decision.allowed) {
          if (decision.kind === "paywall_free_limit") {
            membership.openPaywall({
              reason: "shadowing_limit",
              used: decision.used,
            });
          } else {
            membership.openMemberQuotaExhausted({
              used: decision.used,
              limit: decision.limit,
              resetAt: decision.resetAt,
            });
          }
          return;
        }
      }

      // 开发模拟模式下仅做本地内存评分，不调用真实 ASR，也不写入真实学习记录与云同步
      if (isSimulated) {
        const simulatedEval = evaluateShadowing(targetSentenceText, targetSentenceText);
        setEvaluation(simulatedEval);
        membership?.recordShadowingConsume();
        return;
      }

      const controller = new AbortController();
      evalAbortRef.current = controller;
      setEvaluating(true);
      try {
        const result = await evaluateShadowingAudio({
          expectedText: targetSentenceText,
          audioBlob: clip.blob,
          durationSec: clip.durationSec,
          expectedUserId: targetUserId ?? undefined,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setEvaluation(result);
        const nextStore = saveShadowingResult(sectionKey, targetSentenceIndex, result.grade, result.score);
        setStore(nextStore);
        membership?.recordShadowingConsume();
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (err instanceof ApiError) {
          if (err.code === "MEMBERSHIP_SHADOWING_QUOTA_EXCEEDED" && membership) {
            membership.openPaywall({
              reason: "shadowing_limit",
              used: membership.state.quotas.shadowingUsed,
            });
            return;
          }
          setNotice(err.message);
        } else {
          setNotice("跟读评分暂时不可用，你仍可回放录音并与原音对比");
        }
      } finally {
        if (!controller.signal.aborted) {
          setEvaluating(false);
        }
      }
    },
    [asrConfigured, auth?.user?.id, membership, recorderResetKey, sectionKey, sentence],
  );

  const recorder = useRecorder(recorderResetKey, handleRecorded);

  useEffect(() => {
    evalAbortRef.current?.abort();
    stopCompare();
    setEvaluation(null);
    setEvaluating(false);
    setNotice(null);
  }, [recorderResetKey, stopCompare]);

  useEffect(() => {
    return () => {
      evalAbortRef.current?.abort();
      stopCompare();
    };
  }, [stopCompare]);

  // 交替回放：原音播完（playing -> idle）后停顿 350ms 自动播用户录音
  useEffect(() => {
    if (!comparing) return;
    if (audio.phase === "playing") {
      compareSawPlayingRef.current = true;
      return;
    }
    if (compareSawPlayingRef.current && audio.phase === "idle") {
      compareSawPlayingRef.current = false;
      compareTimerRef.current = window.setTimeout(() => {
        setComparing(false);
        recorder.playSelf();
      }, 350);
    }
  }, [audio.phase, comparing, recorder]);

  const handleToggleRecord = useCallback(() => {
    stopCompare();
    if (recorder.recording) {
      recorder.stop();
      return;
    }
    audio.halt();
    setEvaluation(null);
    setNotice(null);
    void recorder.start();
  }, [audio, recorder, stopCompare]);

  const handleCompare = useCallback(() => {
    if (!recorder.clip) return;
    recorder.stopSelf();
    stopCompare();
    setComparing(true);
    audio.replay();
  }, [audio, recorder, stopCompare]);

  const sectionRecords = store.sections[sectionKey]?.sentences ?? {};

  const segments: ProgressSegment[] = useMemo(
    () =>
      sentences.map((item, i) => {
        if (sectionRecords[String(item.index)]) return "submitted";
        if (i < index) return "skipped";
        return "remaining";
      }),
    [index, sectionRecords, sentences],
  );

  const playing = audio.phase === "playing";
  const transportLabel = playing ? copy.pause : audio.phase === "blocked" ? copy.startPlayback : copy.resume;
  const rateLabel = playbackRateLabel(audio.rate);
  const isLast = index >= sentences.length - 1;

  return (
    <div className={styles.shell}>
      <header className={styles.top}>
        <h1 className={styles.heading}>
          <Button variant="nav" onClick={() => navigate(backTarget)}>
            {`← ${bookTitle} · ${formatSectionHeadingForBook({ bookId }, section.test, section.section)} · 跟读`}
          </Button>
        </h1>
        <p className={styles.count}>{sentences.length > 0 ? `${index + 1} / ${sentences.length}` : ""}</p>
      </header>
      <ProgressBar segments={segments} />
      <Stage>
        {sentence ? (
          <div className={styles.panel}>
            <div className={styles.transport}>
              <Button
                variant="local"
                className={styles.round}
                aria-label={transportLabel}
                aria-pressed={playing}
                disabled={audio.phase === "error" || recorder.recording}
                icon={playing ? <PauseIcon /> : <PlayIcon />}
                onClick={() => {
                  stopCompare();
                  recorder.stopSelf();
                  audio.toggle();
                }}
              />
              <SentenceWave peaks={audio.peaks} progress={audio.progress} playing={playing} />
              <Button
                variant="local"
                className={styles.rate}
                aria-label={`${copy.playbackRate} ${rateLabel}`}
                onClick={audio.cycleRate}
              >
                {rateLabel}
              </Button>
              <Button variant="local" size="compact" onClick={() => setHiddenText((v) => !v)}>
                {hiddenText ? "显示原句" : "隐藏原句"}
              </Button>
            </div>

            <ShadowingSentence text={sentence.text} hidden={hiddenText} evaluation={evaluation} />

            {recorder.error ? <p className={styles.errorText}>{recorder.error}</p> : null}
            {notice ? <p className={styles.noticeText}>{notice}</p> : null}
          </div>
        ) : null}
      </Stage>
      <footer className={styles.bar}>
        <div className={styles.leftActions}>
          {recorder.recording ? (
            <GlassThinkingOrbs
              state="listening"
              label={`正在聆听… ${recorder.elapsedSec.toFixed(1)}s`}
              ariaLabel="正在聆听，点击停止录音"
              onClick={handleToggleRecord}
            />
          ) : evaluating ? (
            <GlassThinkingOrbs state="thinking" label="正在评分…" />
          ) : (
            <Button
              variant="primary"
              size="large"
              disabled={!sentence}
              onClick={handleToggleRecord}
            >
              {recorder.clip ? "重新跟读" : "开始跟读"}
            </Button>
          )}
          {recorder.clip && !recorder.recording ? (
            <>
              <Button
                variant="local"
                onClick={() => {
                  stopCompare();
                  audio.halt();
                  if (recorder.playingSelf) recorder.stopSelf();
                  else recorder.playSelf();
                }}
              >
                {recorder.playingSelf ? "停止回放" : "听我的录音"}
              </Button>
              <Button variant="local" disabled={comparing} onClick={handleCompare}>
                {comparing ? "正在播放原音…" : "原音/自录对照"}
              </Button>
            </>
          ) : null}
          {evaluation && !recorder.recording && !evaluating ? (
            <div className={styles.gradeInline}>
              <span className={styles.gradeLabel}>你的等级：</span>
              <ShadowingGradeButton grade={evaluation.grade} />
              <span className={styles.gradeMessage}>{GRADE_ENCOURAGEMENT[evaluation.grade]}</span>
            </div>
          ) : null}
        </div>
        <div className={styles.navActions}>
          <Button variant="nav" disabled={index <= 0} onClick={() => setIndex((i) => Math.max(0, i - 1))}>
            {`‹ ${copy.previousSentence}`}
          </Button>
          <Button
            variant="nav"
            onClick={() => {
              if (isLast) navigate(backTarget);
              else setIndex((i) => Math.min(sentences.length - 1, i + 1));
            }}
          >
            {isLast ? "完成跟读" : `${copy.nextSentence} ›`}
          </Button>
        </div>
      </footer>
    </div>
  );
}
