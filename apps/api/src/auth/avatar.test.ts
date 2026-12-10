import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { AppError } from "../errors.ts";
import { AVATAR_MAX_DIMENSION, normalizeAvatarImage } from "./avatar.ts";

describe("normalizeAvatarImage", () => {
  it("downscales high-resolution images to max 512x512 WebP", async () => {
    const largePng = await sharp({
      create: {
        width: 1600,
        height: 1200,
        channels: 3,
        background: { r: 22, g: 119, b: 255 },
      },
    })
      .png()
      .toBuffer();

    const result = await normalizeAvatarImage(largePng);
    expect(result.ext).toBe("webp");
    expect(result.contentType).toBe("image/webp");

    const meta = await sharp(result.body).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(AVATAR_MAX_DIMENSION);
    expect(meta.height).toBe(AVATAR_MAX_DIMENSION);
  });

  it("does not upscale images smaller than 512px", async () => {
    const smallJpeg = await sharp({
      create: {
        width: 128,
        height: 128,
        channels: 3,
        background: { r: 82, g: 196, b: 26 },
      },
    })
      .jpeg()
      .toBuffer();

    const result = await normalizeAvatarImage(smallJpeg);
    const meta = await sharp(result.body).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(128);
    expect(meta.height).toBe(128);
  });

  it("rejects non-image payloads and corrupted images", async () => {
    await expect(
      normalizeAvatarImage(Buffer.from("<svg><script>alert(1)</script></svg>")),
    ).rejects.toMatchObject({
      statusCode: 400,
      code: "INVALID_AVATAR_TYPE",
    } satisfies Partial<AppError>);

    const fakePng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    await expect(normalizeAvatarImage(fakePng)).rejects.toMatchObject({
      statusCode: 400,
      code: "INVALID_AVATAR_IMAGE",
    } satisfies Partial<AppError>);
  });
});
