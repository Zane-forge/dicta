import { describe, expect, it } from "vitest";
import {
  AVATAR_RAW_MAX_BYTES,
  AVATAR_UPLOAD_MAX_BYTES,
  PRESET_AVATARS,
  resolveAvatarUrl,
} from "../../config";
import {
  computeCenterSquareCrop,
  encodeCanvasWithinLimit,
  validateAvatarFile,
} from "./avatarImage";

describe("resolveAvatarUrl", () => {
  it("resolves preset avatar ids and falls back to cat.webp", () => {
    expect(resolveAvatarUrl("avatar-1")).toBe(PRESET_AVATARS[0].src);
    expect(resolveAvatarUrl("avatar-10")).toBe(PRESET_AVATARS[9].src);
    expect(resolveAvatarUrl("unknown-id")).toBe(PRESET_AVATARS[0].src);
  });

  it("resolves valid custom avatar filenames to /api/avatars and rejects traversal", () => {
    const valid = "custom:0123456789abcdef0123456789abcdef.webp";
    expect(resolveAvatarUrl(valid)).toBe("/api/avatars/0123456789abcdef0123456789abcdef.webp");
    expect(resolveAvatarUrl("custom:../etc/passwd.png")).toBe(PRESET_AVATARS[0].src);
    expect(resolveAvatarUrl("custom:short.webp")).toBe(PRESET_AVATARS[0].src);
  });
});

describe("validateAvatarFile", () => {
  it("accepts jpg, png, webp within 5MB and rejects unsupported or oversized files", () => {
    expect(validateAvatarFile({ name: "photo.jpg", type: "image/jpeg", size: 1024 })).toBeNull();
    expect(validateAvatarFile({ name: "photo.png", type: "image/png", size: AVATAR_RAW_MAX_BYTES })).toBeNull();
    expect(validateAvatarFile({ name: "photo.webp", type: "", size: 2048 })).toBeNull();

    expect(validateAvatarFile({ name: "bad.svg", type: "image/svg+xml", size: 1024 })).toBeTruthy();
    expect(validateAvatarFile({ name: "bad.gif", type: "image/gif", size: 1024 })).toBeTruthy();
    expect(validateAvatarFile({ name: "empty.png", type: "image/png", size: 0 })).toBeTruthy();
    expect(
      validateAvatarFile({ name: "huge.jpg", type: "image/jpeg", size: AVATAR_RAW_MAX_BYTES + 1 }),
    ).toBeTruthy();
  });
});

describe("computeCenterSquareCrop", () => {
  it("centers square crop on landscape and portrait dimensions", () => {
    expect(computeCenterSquareCrop(1200, 800)).toEqual({ sx: 200, sy: 0, side: 800 });
    expect(computeCenterSquareCrop(600, 1000)).toEqual({ sx: 0, sy: 200, side: 600 });
    expect(computeCenterSquareCrop(512, 512)).toEqual({ sx: 0, sy: 0, side: 512 });
  });
});

describe("encodeCanvasWithinLimit", () => {
  it("steps down quality until under limit and rejects if still oversized", async () => {
    const calls: Array<string> = [];
    const ok = await encodeCanvasWithinLimit(async (type, quality) => {
      calls.push(`${type}:${quality ?? "none"}`);
      const size = calls.length === 1 ? AVATAR_UPLOAD_MAX_BYTES + 100 : 120_000;
      return new Blob([new Uint8Array(size)], { type });
    });
    expect(ok.size).toBe(120_000);
    expect(calls).toEqual(["image/webp:0.88", "image/webp:0.76"]);

    await expect(
      encodeCanvasWithinLimit(async (type) => new Blob([new Uint8Array(AVATAR_UPLOAD_MAX_BYTES + 1)], { type })),
    ).rejects.toThrow();
  });
});
