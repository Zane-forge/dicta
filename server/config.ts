import { dirname, join } from "node:path";
import { resolvePointPolicy } from "../src/lib/points/rules.ts";

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  function integer(key: string, fallback: number) {
    const n = Number(env[key] ?? fallback);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error(`Invalid ${key}`);
    return n;
  }
  const dbPath = env.DB_PATH || "server/data/dicta.sqlite";
  return {
    host: env.HOST?.trim() || "127.0.0.1",
    port: integer("PORT", 3001),
    dbPath,
    avatarDir: env.AVATAR_DIR?.trim() || join(dirname(dbPath), "avatars"),
    feedbackDir: env.FEEDBACK_DIR?.trim() || join(dirname(dbPath), "feedback"),
    feedbackMaxStorageBytes: integer("FEEDBACK_MAX_STORAGE_BYTES", 200 * 1024 * 1024),
    feedbackRateLimitPerHour: integer("FEEDBACK_RATE_LIMIT_PER_HOUR", 6),
    feedbackRateLimitPerDay: integer("FEEDBACK_RATE_LIMIT_PER_DAY", 20),
    feedbackAdminToken: env.FEEDBACK_ADMIN_TOKEN?.trim() || "",
    feishuWebhookUrl: env.FEISHU_WEBHOOK_URL?.trim() || "",
    feishuWebhookSecret: env.FEISHU_WEBHOOK_SECRET?.trim() || "",
    feishuAppId: env.FEISHU_APP_ID?.trim() || "",
    feishuAppSecret: env.FEISHU_APP_SECRET?.trim() || "",
    feishuChatId: env.FEISHU_CHAT_ID?.trim() || "",
    feishuAdminOpenIds: (env.FEISHU_ADMIN_OPEN_IDS ?? "").split(",").map(s => s.trim()).filter(Boolean),
    adminPublicUrl: env.ADMIN_PUBLIC_URL?.trim() || "",
    dialogueAudioDir: env.DIALOGUE_AUDIO_DIR?.trim() || join(dirname(dbPath), "dialogue-audio"),
    dialogueContentDir: env.DIALOGUE_CONTENT_DIR?.trim() || "public/content",
    dailyContentDir: env.DAILY_CONTENT_DIR?.trim() || join(dirname(dbPath), "daily"),
    batchCostsPath: env.BATCH_COSTS_PATH?.trim() || join(dirname(dbPath), "batch-costs.json"),
    usageLogsDir: env.USAGE_LOGS_DIR?.trim() || join(dirname(dbPath), "usage-logs"),
    dailyModel: env.DAILY_MODEL?.trim() || "deepseek-flash",
    dailyLlmBaseUrl: env.DAILY_LLM_BASE_URL?.trim() || "https://api.deepseek.com",
    dailyLlmApiKey: env.DAILY_LLM_API_KEY?.trim() || env.DEEPSEEK_API_KEY?.trim() || "",
    copilotContentApiKey: env.COPILOT_CONTENT_API_KEY?.trim() || "",
    copilotContentModel: env.COPILOT_CONTENT_MODEL?.trim() || "deepseek-v4-pro",
    importMaterialsDir: env.IMPORT_MATERIALS_DIR?.trim() || join(dirname(dbPath), "imports"),
    importFreeDailyLimit: integer("IMPORT_FREE_DAILY_LIMIT", 1),
    importMaxImageBytes: integer("IMPORT_MAX_IMAGE_BYTES", 5 * 1024 * 1024),
    importOcrApiKey: env.IMPORT_OCR_API_KEY?.trim() || env.DASHSCOPE_API_KEY?.trim() || "",
    importOcrModel: env.IMPORT_OCR_MODEL?.trim() || "qwen-vl-ocr",
    importOcrBaseUrl:
      env.IMPORT_OCR_BASE_URL?.trim() ||
      env.DASHSCOPE_ASR_BASE_URL?.trim() ||
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
    reviewAiApiKey: env.REVIEW_AI_API_KEY?.trim() || env.DEEPSEEK_API_KEY?.trim() || "",
    reviewAiModel: env.REVIEW_AI_MODEL?.trim() || "deepseek-chat",
    reviewAiBaseUrl: env.REVIEW_AI_BASE_URL?.trim() || "https://api.deepseek.com",
    reviewAiRateLimitPerMin: integer("REVIEW_AI_RATE_LIMIT_PER_MIN", 10),
    reviewAiRateLimitPerDay: integer("REVIEW_AI_RATE_LIMIT_PER_DAY", 60),
    deepseekApiKey: env.DEEPSEEK_API_KEY?.trim() || "",
    dialogueTtsMode: (env.DIALOGUE_TTS_MODE?.trim() || "hybrid") as "hybrid" | "deepseek_tts" | "kokoro_local",
    kokoroPython: env.KOKORO_PYTHON?.trim() || "experiments/cost-dashboard/data/kokoro-venv/bin/python",
    kokoroModelDir: env.KOKORO_MODEL_DIR?.trim() || "experiments/cost-dashboard/data/kokoro-models",
    kokoroThreads: integer("KOKORO_THREADS", 1),
    dialogueLeaseMs: integer("DIALOGUE_LEASE_MS", 120_000),
    dialoguePrefetchEnabled: env.DIALOGUE_PREFETCH_ENABLED?.trim().toLowerCase() !== "false",
    dialoguePrefetchTtlDays: integer("DIALOGUE_PREFETCH_TTL_DAYS", 30),
    dialogueStagedRevealMs: integer("DIALOGUE_STAGED_REVEAL_MS", 15_000),
    cookieSecure: env.COOKIE_SECURE === "true",
    trustProxy: env.TRUST_PROXY === "true",
    allowedOrigins: (env.ALLOWED_ORIGINS ?? "").split(",").map(s => s.trim()).filter(Boolean),
    accessKeyId: env.ALIYUN_ACCESS_KEY_ID?.trim() || "",
    accessKeySecret: env.ALIYUN_ACCESS_KEY_SECRET?.trim() || "",
    signName: env.PNVS_SIGN_NAME?.trim() || "",
    templateCode: env.PNVS_TEMPLATE_CODE?.trim() || "",
    templateParam: env.PNVS_TEMPLATE_PARAM_JSON || '{"code":"##code##","min":"5"}',
    schemeName: env.PNVS_SCHEME_NAME?.trim(),
    endpoint: env.PNVS_ENDPOINT || "dypnsapi.aliyuncs.com",
    codeLength: integer("SMS_CODE_LENGTH", 6),
    validSeconds: integer("SMS_VALID_SECONDS", 300),
    cooldownSeconds: integer("SMS_COOLDOWN_SECONDS", 60),
    maxAttempts: integer("SMS_MAX_ATTEMPTS", 5),
    phoneDailyLimit: integer("SMS_PHONE_DAILY_LIMIT", 10),
    ipWindowSeconds: integer("SMS_IP_WINDOW_SECONDS", 600),
    ipWindowLimit: integer("SMS_IP_WINDOW_LIMIT", 10),
    ipDailyLimit: integer("SMS_IP_DAILY_LIMIT", 30),
    dashscopeApiKey: env.DASHSCOPE_API_KEY?.trim() || "",
    dashscopeAsrModel: env.DASHSCOPE_ASR_MODEL?.trim() || "qwen3-asr-flash",
    dashscopeAsrBaseUrl: env.DASHSCOPE_ASR_BASE_URL?.trim() || "https://dashscope.aliyuncs.com/compatible-mode/v1",
    shadowingMaxAudioBytes: integer("SHADOWING_MAX_AUDIO_BYTES", 2 * 1024 * 1024),
    shadowingRateLimitPerMin: integer("SHADOWING_RATE_LIMIT_PER_MIN", 20),
    shadowingRateLimitPerDay: integer("SHADOWING_RATE_LIMIT_PER_DAY", 300),
    pointsPolicy: resolvePointPolicy(env.POINTS_POLICY_JSON),
  };
}
export type Config = ReturnType<typeof loadConfig>;
