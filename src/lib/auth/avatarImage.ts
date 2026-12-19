import {
  AVATAR_OUTPUT_SIZE,
  AVATAR_RAW_MAX_BYTES,
  AVATAR_UPLOAD_MAX_BYTES,
} from "../../config";
import { copy } from "../../copy";

const ALLOWED_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const ALLOWED_EXTENSION_PATTERN = /\.(jpe?g|png|webp)$/i;
const ENCODE_ATTEMPTS: ReadonlyArray<{ type: string; quality?: number }> = [
  { type: "image/webp", quality: 0.88 },
  { type: "image/webp", quality: 0.76 },
  { type: "image/webp", quality: 0.64 },
  { type: "image/png" },
];

export function isSupportedAvatarFileType(file: Pick<File, "type" | "name">): boolean {
  if (file.type) {
    return ALLOWED_IMAGE_MIME_TYPES.has(file.type.toLowerCase());
  }
  return ALLOWED_EXTENSION_PATTERN.test(file.name);
}

export function validateAvatarFile(file: Pick<File, "type" | "name" | "size">): string | null {
  if (!isSupportedAvatarFileType(file)) {
    return copy.profileAvatarBadType;
  }
  if (file.size <= 0 || file.size > AVATAR_RAW_MAX_BYTES) {
    return copy.profileAvatarFileTooLarge;
  }
  return null;
}

export function computeCenterSquareCrop(width: number, height: number): {
  sx: number;
  sy: number;
  side: number;
} {
  const side = Math.min(width, height);
  return {
    sx: Math.floor((width - side) / 2),
    sy: Math.floor((height - side) / 2),
    side,
  };
}

export async function encodeCanvasWithinLimit(
  encode: (type: string, quality?: number) => Promise<Blob | null>,
  maxBytes = AVATAR_UPLOAD_MAX_BYTES,
): Promise<Blob> {
  for (const attempt of ENCODE_ATTEMPTS) {
    const blob = await encode(attempt.type, attempt.quality);
    if (blob && blob.size > 0 && blob.size <= maxBytes) {
      return blob;
    }
  }
  throw new Error(copy.profileAvatarCompressTooLarge);
}

function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(copy.profileAvatarDecodeError));
    };
    img.src = url;
  });
}

/**
 * 在浏览器本地把用户图片居中裁成 256×256 正方形并压缩，同时剥离拍摄位置等 EXIF 元数据。
 */
export async function prepareAvatarUpload(file: File): Promise<Blob> {
  const invalid = validateAvatarFile(file);
  if (invalid) {
    throw new Error(invalid);
  }

  const img = await loadImageElement(file);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (width <= 0 || height <= 0) {
    throw new Error(copy.profileAvatarDecodeError);
  }

  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_OUTPUT_SIZE;
  canvas.height = AVATAR_OUTPUT_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error(copy.profileAvatarDecodeError);
  }

  const { sx, sy, side } = computeCenterSquareCrop(width, height);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE);

  return encodeCanvasWithinLimit(
    (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality)),
  );
}
