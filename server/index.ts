import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import { runMigrations } from "./migrate.ts";
import { PnvsSmsGateway } from "./sms/pnvs.ts";

if (existsSync(".env") && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(".env");
}

// The shared frontend modules use bundler-style relative imports. Resolve those
// files for Node's native TypeScript loader only when running source .ts directly.
if (import.meta.url.endsWith(".ts")) {
  const src = new URL("../src/", import.meta.url).href;
  registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(src) && specifier.startsWith(".")) {
        for (const suffix of [".ts", "/index.ts"]) {
          const url = new URL(specifier + suffix, context.parentURL);
          if (url.href.startsWith(src) && existsSync(url)) return next(url.href, context);
        }
      }
      return next(specifier, context);
    },
  });
}

const { createApp } = await import("./app.ts");
const { createFeishuBot } = await import("./notify/feishuApp.ts");
const { DeepSeekTtsProvider, DialogueWorker, HybridTtsProvider, KokoroLocalTtsProvider } = await import("./dialogue/index.ts");
const { recoverInterruptedImportJobs } = await import("./imports/service.ts");
const config = loadConfig();
const db = openDb(config.dbPath);
runMigrations(db, config.pointsPolicy);
recoverInterruptedImportJobs(db, Date.now());
function createDialogueTts() {
  const kokoro = new KokoroLocalTtsProvider({
    pythonPath: config.kokoroPython,
    modelDir: config.kokoroModelDir,
    threads: config.kokoroThreads,
  });
  const deepseek = new DeepSeekTtsProvider({ apiKey: config.deepseekApiKey });
  if (config.dialogueTtsMode === "deepseek_tts") return deepseek;
  if (config.dialogueTtsMode === "kokoro_local") return kokoro;
  return new HybridTtsProvider({ fastProvider: deepseek, slowProvider: kokoro });
}
const dialogueWorker = config.deepseekApiKey
  ? new DialogueWorker({
      db,
      audioDir: config.dialogueAudioDir,
      contentDir: config.dialogueContentDir,
      apiKey: config.deepseekApiKey,
      leaseMs: config.dialogueLeaseMs,
      prefetchEnabled: config.dialoguePrefetchEnabled,
      prefetchTtlDays: config.dialoguePrefetchTtlDays,
      tts: createDialogueTts(),
    })
  : undefined;
dialogueWorker?.start();
const feishuBot = createFeishuBot(db, config, Date.now);
feishuBot?.start();
const server = createApp(db, config, new PnvsSmsGateway(config), Date.now, dialogueWorker);
server.listen(config.port, config.host, () => {
  console.log(`Dicta API listening on http://${config.host}:${config.port}`);
});

function shutdown() {
  feishuBot?.stop();
  server.close(async () => {
    await dialogueWorker?.stop().catch(() => {});
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
