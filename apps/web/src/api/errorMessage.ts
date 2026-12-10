import { type MessageKey, zhCNMessages } from "../preferences/messages.ts";
import { ApiError } from "./client.ts";

type TranslateFn = (
  key: MessageKey,
  params?: Record<string, string | number>,
) => string;

export function resolveApiErrorMessage(
  error: unknown,
  t: TranslateFn,
  fallbackKey: MessageKey,
): string {
  if (error instanceof ApiError) {
    const codeKey = `err.${error.code}`;
    if (Object.hasOwn(zhCNMessages, codeKey)) {
      return t(codeKey as MessageKey);
    }
  }
  return t(fallbackKey);
}
