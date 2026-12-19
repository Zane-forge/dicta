import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

function pad(n) {
  return String(n).padStart(2, "0");
}

function timestampTag(now = new Date()) {
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

const sourcePath = path.resolve(process.env.DB_PATH || "./server/data/dicta.sqlite");
const backupDir = path.resolve(process.argv[2] || process.env.BACKUP_DIR || "./backups");
const retentionDays = Number(process.env.BACKUP_RETENTION_DAYS || 14);

if (!fs.existsSync(sourcePath)) {
  console.error(`数据库文件不存在: ${sourcePath}`);
  process.exit(1);
}

fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
const destPath = path.join(backupDir, `dicta-${timestampTag()}.db`);

const db = new DatabaseSync(sourcePath, { readOnly: true });
try {
  await backup(db, destPath);
  fs.chmodSync(destPath, 0o600);
  console.log(`已完成热备份: ${destPath}`);
} finally {
  db.close();
}

const avatarSourceDir = path.resolve(process.env.AVATAR_DIR || path.join(path.dirname(sourcePath), "avatars"));
if (fs.existsSync(avatarSourceDir)) {
  const destDir = path.join(backupDir, "avatars");
  fs.mkdirSync(destDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(destDir, 0o700);
  const validName = /^[a-f0-9]{32}\.(webp|png|jpg)$/;
  const files = new Set(fs.readdirSync(avatarSourceDir, { withFileTypes: true })
    .filter(entry => entry.isFile() && validName.test(entry.name)).map(entry => entry.name));

  for (const name of files) {
    const dest = path.join(destDir, name);
    const existing = fs.lstatSync(dest, { throwIfNoEntry: false });
    // Each upload gets an immutable filename. Publish complete copies atomically.
    if (existing?.isFile()) {
      if ((existing.mode & 0o777) !== 0o600) fs.chmodSync(dest, 0o600);
      continue;
    }
    const bytes = fs.readFileSync(path.join(avatarSourceDir, name));
    const temp = path.join(destDir, randomUUID() + ".tmp");
    try {
      fs.writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
      fs.renameSync(temp, dest);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
  for (const entry of fs.readdirSync(destDir, { withFileTypes: true })) {
    if (entry.isFile() && validName.test(entry.name) && !files.has(entry.name)) {
      fs.unlinkSync(path.join(destDir, entry.name));
    }
  }
  console.log(`已备份头像 ${files.size} 个`);
}

if (Number.isFinite(retentionDays) && retentionDays > 0) {
  const cutoff = Date.now() - retentionDays * 86_400_000;
  for (const name of fs.readdirSync(backupDir)) {
    if (!/^dicta-\d{8}-\d{6}\.db$/.test(name)) continue;
    const full = path.join(backupDir, name);
    const stat = fs.statSync(full);
    if (stat.mtimeMs < cutoff) {
      fs.unlinkSync(full);
    }
  }
}
