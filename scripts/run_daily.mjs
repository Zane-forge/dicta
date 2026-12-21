// Use the same .env syntax as the API. systemd supplies its EnvironmentFile directly.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
if (existsSync(".env")) process.loadEnvFile(".env");
const child = spawnSync("python3", ["scripts/daily/produce.py", ...process.argv.slice(2)], { stdio: "inherit" });
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
