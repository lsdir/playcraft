import sharp from "sharp";
import { AppError } from "../errors.ts";

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_MAX_DIMENSION = 512;
export const AVATAR_MAX_INPUT_PIXELS = 16_000_000;
export const AVATAR_WEBP_QUALITY = 80;

export interface NormalizedAvatar {
  readonly body: Buffer;
  readonly ext: "webp";
  readonly contentType: "image/webp";
}

export async function normalizeAvatarImage(
  buffer: Buffer,
): Promise<NormalizedAvatar> {
  if (buffer.length === 0 || buffer.length > AVATAR_MAX_BYTES) {
    throw new AppError(400, "INVALID_AVATAR_SIZE", "头像文件大小需在 2MB 以内");
  }

  if (!hasSupportedImageMagic(buffer)) {
    throw new AppError(
      400,
      "INVALID_AVATAR_TYPE",
      "仅支持 PNG、JPEG、WebP 格式图片",
    );
  }

  try {
    const body = await sharp(buffer, {
      failOn: "error",
      limitInputPixels: AVATAR_MAX_INPUT_PIXELS,
    })
      .rotate()
      .resize(AVATAR_MAX_DIMENSION, AVATAR_MAX_DIMENSION, {
        fit: "cover",
        position: "centre",
        withoutEnlargement: true,
      })
      .webp({ quality: AVATAR_WEBP_QUALITY })
      .toBuffer();

    return {
      body,
      ext: "webp",
      contentType: "image/webp",
    };
  } catch {
    throw new AppError(
      400,
      "INVALID_AVATAR_IMAGE",
      "无法解析头像图片，请选择有效的 PNG、JPEG 或 WebP 文件",
    );
  }
}

function hasSupportedImageMagic(buffer: Buffer): boolean {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return true;
  }

  // JPEG: FF D8 FF
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return true;
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return true;
  }

  return false;
}
