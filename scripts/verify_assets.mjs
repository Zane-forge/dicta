import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isReviewIndex, isReviewLesson } from "../src/lib/papers/reviewContent.ts";

const CONTENT_ROOT = path.resolve("public/content");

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

function verifyReviews(papersRoot, papersCatalog, missing) {
  const dir = path.join(papersRoot, "reviews/v1");
  const manifest = path.join(dir, "manifest.json");
  let index;
  try {
    index = readJson(manifest);
    if (!isReviewIndex(index) || !Object.keys(index.groups).length) throw new Error("invalid review index");
  } catch (error) {
    missing.push(`${manifest}: ${error.message}`);
    return 0;
  }

  // 校验所有可用四六级题组均在 manifest 中有完整映射
  for (const group of papersCatalog) {
    if (group.availability !== "available") continue;
    if (group.exam !== "cet4" && group.exam !== "cet6") continue;
    const entries = index.groups[group.id];
    if (!entries || entries.length === 0) {
      missing.push(`${manifest}: missing CET review group ${group.id}`);
      continue;
    }
    const detailPath = path.join(papersRoot, group.bookId, `${group.id}.json`);
    if (fs.existsSync(detailPath)) {
      const detail = readJson(detailPath);
      const expectedNums = new Set();
      for (const block of detail.blocks ?? []) {
        for (const q of block.questions ?? []) {
          for (const n of q.numbers ?? []) expectedNums.add(n);
        }
      }
      const indexedNums = new Set(entries.flatMap((e) => e.questionNumbers));
      for (const n of expectedNums) {
        if (!indexedNums.has(n)) {
          missing.push(`${manifest}: ${group.id} missing question ${n}`);
        }
      }
    }
  }

  let count = 0;
  for (const [groupId, entries] of Object.entries(index.groups)) {
    for (const entry of entries) {
      const filename = path.join(dir, `${entry.id}.json`);
      try {
        const lesson = readJson(filename);
        if (!isReviewLesson(lesson)) throw new Error("invalid review lesson schema");
        if (lesson.id !== entry.id || lesson.groupId !== groupId) throw new Error("review ID mismatch");
        const lessonNums = lesson.questions.map((q) => q.number).sort((a, b) => a - b);
        if (JSON.stringify(lessonNums) !== JSON.stringify(entry.questionNumbers)) {
          throw new Error("questionNumbers mismatch with manifest");
        }
        checkFile(papersRoot, lesson.audio, missing);
        count++;
      } catch (error) {
        missing.push(`${filename}: ${error.message}`);
      }
    }
  }
  return count;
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

  const reviewLessonsCount = verifyReviews(papersRoot, papersCatalog, missing);
  return {
    ok: missing.length === 0,
    books: books.length,
    intensiveAudioCount,
    paperAudioCount,
    mapImageCount,
    reviewLessonsCount,
    missing,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = verifyPublishedAssets();
  if (!result.ok) {
    console.error(`发布资源校验发现 ${result.missing.length} 个问题：`);
    for (const item of result.missing.slice(0, 10)) {
      console.error(`  - ${item}`);
    }
    if (result.missing.length > 10) {
      console.error(`  ... 及另外 ${result.missing.length - 10} 个文件`);
    }
    console.error("请根据出错路径运行 npm run prepare:content、npm run prepare:cet 或 npm run publish:cet-reviews 后再构建。");
    process.exit(1);
  }
  console.log(
    `Assets verified: ${result.books} books, ${result.intensiveAudioCount} intensive audio files, ${result.paperAudioCount} paper audio files, ${result.mapImageCount} map images, ${result.reviewLessonsCount} review lessons.`,
  );
}
