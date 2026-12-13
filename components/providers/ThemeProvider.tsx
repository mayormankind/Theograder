"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

import { resolveInitialTheme, type Theme } from "@/lib/utils/theme";

export type { Theme };

interface ThemeContextType {
  theme: Theme;
  mounted: boolean;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);
const STORAGE_KEY = "theograder-theme";


export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("light");
  const [mounted, setMounted] = useState(false);

  // Resolve the initial theme on mount: saved preference wins, then the OS.
  useEffect(() => {
    const initial = resolveInitialTheme(
      window.localStorage.getItem(STORAGE_KEY),
      window.matchMedia("(prefers-color-scheme: dark)").matches,
    );
    setThemeState(initial);
    document.documentElement.dataset.theme = initial;
    setMounted(true);
  }, []);

  // Instant swap: suppress transitions for the flip frame so every
  // surface changes in one paint, then restore them next frame so
  // hover feedback works normally. The dataset write and the React
  // state update happen in the same handler/commit, so CSS tokens
  // and context readers (charts, icons) flip together.
  const applyTheme = useCallback((next: Theme) => {
    const root = document.documentElement;
    root.classList.add("theme-switching");
    root.dataset.theme = next;
    window.localStorage.setItem(STORAGE_KEY, next);
    setThemeState(next);
    // Force reflow so the no-transition state is committed before
    // transitions are re-enabled.
    void root.offsetHeight;
    window.requestAnimationFrame(() => {
      root.classList.remove("theme-switching");
    });
  }, []);

  const setTheme = useCallback(
    (next: Theme) => {
      applyTheme(next);
    },
    [applyTheme],
  );

  const toggleTheme = useCallback(() => {
    applyTheme(theme === "light" ? "dark" : "light");
  }, [applyTheme, theme]);

  return (
    <ThemeContext.Provider value={{ theme, mounted, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
