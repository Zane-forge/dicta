import { spawn } from "node:child_process";
import { resolve } from "node:path";
import type { Config } from "../config.ts";
import type { DailyExamId } from "../daily.ts";

export type ImportJobStage = "queued" | "generating_audio" | "generating_questions";

export interface RunImportJobInput {
  materialId: string;
  outDir: string;
  exam: DailyExamId;
  text: string;
  onStage: (stage: ImportJobStage) => void;
}

export interface RunImportJobResult {
  title: string;
  summary: string;
  difficulty: string;
  wordCount: number;
  durationSec: number;
  questionCount: number;
  voice: string;
  accent: string;
}

export type ImportJobRunner = (input: RunImportJobInput) => Promise<RunImportJobResult>;

export function createPythonImportRunner(config: Config): ImportJobRunner {
  const scriptPath = resolve("scripts/daily/import_produce.py");
  return (input: RunImportJobInput) =>
    new Promise<RunImportJobResult>((resolvePromise, rejectPromise) => {
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        KOKORO_PYTHON: process.env.KOKORO_PYTHON || config.kokoroPython,
        KOKORO_MODEL_DIR: process.env.KOKORO_MODEL_DIR || config.kokoroModelDir,
        KOKORO_THREADS: process.env.KOKORO_THREADS || String(config.kokoroThreads),
      };
      if (config.deepseekApiKey && !env.DEEPSEEK_API_KEY) {
        env.DEEPSEEK_API_KEY = config.deepseekApiKey;
      }

      const child = spawn("python3", [scriptPath], {
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });

      let stdoutBuf = "";
      let stderrBuf = "";
      let doneMaterial: RunImportJobResult | null = null;
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill("SIGKILL");
        rejectPromise(new Error("生成超时，请重试"));
      }, 300_000);

      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdoutBuf += chunk;
        let idx = stdoutBuf.indexOf("\n");
        while (idx !== -1) {
          const line = stdoutBuf.slice(0, idx).trim();
          stdoutBuf = stdoutBuf.slice(idx + 1);
          if (line.startsWith("{")) {
            try {
              const msg = JSON.parse(line) as Record<string, unknown>;
              if (
                msg.event === "stage" &&
                (msg.stage === "generating_audio" || msg.stage === "generating_questions")
              ) {
                input.onStage(msg.stage);
              } else if (msg.event === "done" && msg.material && typeof msg.material === "object") {
                const m = msg.material as Record<string, unknown>;
                doneMaterial = {
                  title: String(m.title ?? ""),
                  summary: String(m.summary ?? ""),
                  difficulty: String(m.difficulty ?? ""),
                  wordCount: Number(m.wordCount ?? 0),
                  durationSec: Number(m.durationSec ?? 0),
                  questionCount: Number(m.questionCount ?? 0),
                  voice: String(m.voice ?? ""),
                  accent: String(m.accent ?? ""),
                };
              }
            } catch {
              // Ignore non-JSON lines from subprocess stdout.
            }
          }
          idx = stdoutBuf.indexOf("\n");
        }
      });

      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => {
        if (stderrBuf.length < 4096) stderrBuf += chunk;
      });

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejectPromise(err);
      });

      child.on("close", (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0 && doneMaterial) {
          resolvePromise(doneMaterial);
          return;
        }
        const detail = stderrBuf.trim().split("\n").slice(-2).join(" ").slice(0, 240);
        rejectPromise(new Error(detail || `生成进程异常退出（code=${code ?? "unknown"}）`));
      });

      child.stdin.write(
        JSON.stringify({
          outDir: input.outDir,
          exam: input.exam,
          text: input.text,
          materialId: input.materialId,
        }),
      );
      child.stdin.end();
    });
}
