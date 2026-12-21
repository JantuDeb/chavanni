import { useCallback, useEffect, useState } from "react";
import type { ThemeMode } from "../components/shell/AppShell";

/** Light/dark/system preference, persisted in localStorage and applied to <html>. */
export function useThemeMode() {
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    return (localStorage.getItem("chavanni_theme") as ThemeMode) || "system";
  });
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    localStorage.setItem("chavanni_theme", themeMode);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const target = themeMode === "system" ? (mq.matches ? "dark" : "light") : themeMode;
      document.documentElement.setAttribute("data-theme", target);
      // Phone browser chrome (status bar, address bar) follows the chosen theme, not only the OS one.
      const paper = target === "dark" ? "#10131c" : "#f3ead8";
      document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
        meta.setAttribute("content", paper);
      });
      setResolvedTheme(target);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [themeMode]);

  const cycleTheme = useCallback(
    () => setThemeMode((m) => (m === "system" ? "light" : m === "light" ? "dark" : "system")),
    []
  );

  return { themeMode, setThemeMode, resolvedTheme, cycleTheme };
}
