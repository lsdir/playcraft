import { theme } from "antd";
import {
  type ReactNode,
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

export type ThemeMode = "light" | "dark";

const STORAGE_KEY = "af_theme";

function readInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // Ignore storage access errors.
  }
  return "light";
}

export interface ThemeContextValue {
  readonly mode: ThemeMode;
  readonly algorithm: typeof theme.defaultAlgorithm;
  setMode(mode: ThemeMode): void;
  toggleMode(): void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(readInitialTheme);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, mode);
    } catch {
      // Ignore storage access errors.
    }
    document.documentElement.dataset.theme = mode;
  }, [mode]);

  const value: ThemeContextValue = {
    mode,
    algorithm: mode === "dark" ? theme.darkAlgorithm : theme.defaultAlgorithm,
    setMode(next) {
      setModeState(next);
    },
    toggleMode() {
      setModeState((prev) => (prev === "dark" ? "light" : "dark"));
    },
  };

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

export function useThemeMode(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useThemeMode must be used inside ThemeProvider");
  }
  return ctx;
}
