import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import type { Config } from "../config.ts";
import { HttpError } from "../errors.ts";
import { appendUsageLog } from "../usageLog.ts";
import { parseOcrImagesPayload, type ImportOcrProvider } from "./ocr.ts";
import type { ImportJobRunner } from "./runner.ts";
import {
  getImportedMaterialDetail,
  getImportJob,
  getImportQuota,
  listImportedMaterials,
  readImportedMaterialAudio,
  submitImportJob,
} from "./service.ts";

export interface ImportRouteContext {
  db: DatabaseSync;
  config: Config;
  userId: string;
  now: number;
  ocr: ImportOcrProvider;
  runner: ImportJobRunner;
}

export async function handleImportRoute(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  body: Record<string, unknown>,
  ctx: ImportRouteContext,
) {
  const method = req.method ?? "GET";

  if (method === "GET" && pathname === "/api/imports") {
    return listImportedMaterials(ctx.db, ctx.userId);
  }

  if (method === "GET" && pathname === "/api/imports/quota") {
    return getImportQuota(ctx.db, ctx.config, ctx.userId, ctx.now);
  }

  if (method === "POST" && pathname === "/api/imports/ocr") {
    const images = parseOcrImagesPayload(body.images, ctx.config.importMaxImageBytes);
    const result = await ctx.ocr.recognizeImages(images);
    appendUsageLog(
      ctx.config.usageLogsDir,
      {
        module: "import_ocr",
        model: ctx.config.importOcrModel,
        baseUrl: ctx.config.importOcrBaseUrl,
        calls: 1,
        images: images.length,
      },
      ctx.now,
    );
    return result;
  }

  if (method === "POST" && pathname === "/api/imports/jobs") {
    return submitImportJob(ctx.db, ctx.config, ctx.userId, body, ctx.now, ctx.runner);
  }

  const jobMatch = /^\/api\/imports\/jobs\/([^/]+)$/.exec(pathname);
  if (method === "GET" && jobMatch) {
    return { job: getImportJob(ctx.db, ctx.userId, jobMatch[1], ctx.now) };
  }

  const audioMatch = /^\/api\/imports\/([^/]+)\/audio$/.exec(pathname);
  if (method === "GET" && audioMatch) {
    const slice = readImportedMaterialAudio(
      ctx.db,
      ctx.config,
      ctx.userId,
      audioMatch[1],
      req.headers.range,
    );
    res.statusCode = slice.status;
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Content-Length", slice.bytes.length);
    if (slice.status === 206) {
      res.setHeader("Content-Range", `bytes ${slice.start}-${slice.end}/${slice.totalSize}`);
    }
    res.end(slice.bytes);
    return;
  }

  const detailMatch = /^\/api\/imports\/([^/]+)$/.exec(pathname);
  if (method === "GET" && detailMatch) {
    return getImportedMaterialDetail(ctx.db, ctx.config, ctx.userId, detailMatch[1]);
  }

  throw new HttpError(404, "NOT_FOUND", "接口不存在");
}
