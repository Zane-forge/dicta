import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CONTENT_ROOT = path.resolve("public/content");
const PAPERS_ROOT = path.join(CONTENT_ROOT, "papers");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function checkFile(baseDir, relativePath, missing) {
  if (typeof relativePath !== "string" || relativePath.length === 0) {
    missing.push(`${baseDir}/<empty>`);
    return;
  }
  const resolved = path.resolve(baseDir, relativePath);
  if (!resolved.startsWith(`${baseDir}${path.sep}`)) {
    missing.push(`invalid path outside root: ${relativePath}`);
    return;
  }
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size === 0) {
      missing.push(path.relative(process.cwd(), resolved));
    }
  } catch {
    missing.push(path.relative(process.cwd(), resolved));
  }
}

export function verifyPublishedAssets(contentRoot = CONTENT_ROOT) {
  const papersRoot = path.join(contentRoot, "papers");
  const missing = [];
  let intensiveAudioCount = 0;
  let paperAudioCount = 0;
  let mapImageCount = 0;

  const booksCatalog = readJson(path.join(contentRoot, "catalog.json"));
  const books = Array.isArray(booksCatalog?.books) ? booksCatalog.books : [];
  if (books.length === 0) {
    throw new Error("public/content/catalog.json has no books");
  }

  for (const book of books) {
    const bookDir = path.join(contentRoot, book.path);
    const indexPath = path.join(bookDir, "index.json");
    if (!fs.existsSync(indexPath)) {
      missing.push(path.relative(process.cwd(), indexPath));
      continue;
    }
    const index = readJson(indexPath);
    for (const meta of index.sections ?? []) {
      const secPath = path.join(bookDir, `${meta.id}.json`);
      if (!fs.existsSync(secPath)) {
        missing.push(path.relative(process.cwd(), secPath));
        continue;
      }
      const section = readJson(secPath);
      for (const sentence of section.sentences ?? []) {
        intensiveAudioCount += 1;
        checkFile(bookDir, sentence.audio, missing);
      }
    }
  }

  const papersCatalog = readJson(path.join(papersRoot, "catalog.json"));
  if (!Array.isArray(papersCatalog) || papersCatalog.length === 0) {
    throw new Error("public/content/papers/catalog.json must be a non-empty array");
  }
  for (const group of papersCatalog) {
    if (group.availability !== "available") continue;
    const detailPath = path.join(papersRoot, group.bookId, `${group.id}.json`);
    if (!fs.existsSync(detailPath)) {
      missing.push(path.relative(process.cwd(), detailPath));
      continue;
    }
    const detail = readJson(detailPath);
    paperAudioCount += 1;
    checkFile(papersRoot, detail.audio, missing);
    for (const block of detail.blocks ?? []) {
      if (block.kind === "map") {
        mapImageCount += 1;
        checkFile(papersRoot, block.image, missing);
      }
    }
  }

  return {
    ok: missing.length === 0,
    books: books.length,
    intensiveAudioCount,
    paperAudioCount,
    mapImageCount,
    missing,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = verifyPublishedAssets();
  if (!result.ok) {
    console.error(`缺少 ${result.missing.length} 个发布必需的音频或素材文件：`);
    for (const item of result.missing.slice(0, 10)) {
      console.error(`  - ${item}`);
    }
    if (result.missing.length > 10) {
      console.error(`  ... 及另外 ${result.missing.length - 10} 个文件`);
    }
    console.error("请先运行 npm run prepare:content 或 npm run prepare:cet 补齐本地素材后再构建。");
    process.exit(1);
  }
  console.log(
    `Assets verified: ${result.books} books, ${result.intensiveAudioCount} intensive audio files, ${result.paperAudioCount} paper audio files, ${result.mapImageCount} map images.`,
  );
}
