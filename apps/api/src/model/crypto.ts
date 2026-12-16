import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const VERSION_PREFIX = "v1";

export class SecretBox {
  readonly #key: Buffer;

  constructor(secretKey: string) {
    this.#key = createHash("sha256").update(secretKey).digest();
  }

  encrypt(plaintext: string): string {
    if (!plaintext) return "";
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.#key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${VERSION_PREFIX}:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
  }

  decrypt(encoded: string): string {
    if (!encoded) return "";
    const parts = encoded.split(":");
    if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
      throw new Error("Invalid encrypted secret format");
    }
    const [, ivHex, tagHex, dataHex] = parts;
    if (!ivHex || !tagHex || !dataHex) {
      throw new Error("Malformed encrypted secret payload");
    }
    const iv = Buffer.from(ivHex, "hex");
    const tag = Buffer.from(tagHex, "hex");
    if (
      ivHex.length !== IV_BYTES * 2 ||
      iv.length !== IV_BYTES ||
      tagHex.length !== AUTH_TAG_BYTES * 2 ||
      tag.length !== AUTH_TAG_BYTES
    ) {
      throw new Error("Malformed encrypted secret payload");
    }
    const decipher = createDecipheriv(ALGORITHM, this.#key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  }
}

export function maskApiKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) {
    return "****";
  }
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}
