import type { Locale as AntdLocale } from "antd/es/locale";
import enUS from "antd/locale/en_US";
import zhCN from "antd/locale/zh_CN";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { type MessageKey, enUSMessages, zhCNMessages } from "./messages.ts";

export type AppLocale = "zh-CN" | "en-US";

const STORAGE_KEY = "pc_locale";

const DICTIONARIES: Record<AppLocale, Record<MessageKey, string>> = {
  "zh-CN": zhCNMessages,
  "en-US": enUSMessages,
};

const ANTD_LOCALES: Record<AppLocale, AntdLocale> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

function readInitialLocale(): AppLocale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "zh-CN" || saved === "en-US") return saved;
  } catch {
    // Ignore storage access errors.
  }
  return "zh-CN";
}

export interface I18nContextValue {
  readonly locale: AppLocale;
  readonly antdLocale: AntdLocale;
  setLocale(locale: AppLocale): void;
  t(key: MessageKey, params?: Record<string, string | number>): string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<AppLocale>(readInitialLocale);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // Ignore storage access errors.
    }
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback((next: AppLocale) => {
    setLocaleState(next);
  }, []);

  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => {
      let template = DICTIONARIES[locale][key];
      if (params) {
        for (const [paramKey, paramValue] of Object.entries(params)) {
          template = template.replaceAll(`{${paramKey}}`, String(paramValue));
        }
      }
      return template;
    },
    [locale],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      antdLocale: ANTD_LOCALES[locale],
      setLocale,
      t,
    }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useI18n must be used inside I18nProvider");
  }
  return ctx;
}
