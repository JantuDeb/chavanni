export interface ChartTokens {
  ink: string;
  inkMuted: string;
  rule: string;
  accent: string;
  accentSoft: string;
  gold: string;
  gain: string;
  loss: string;
  warning: string;
  surfaceRaised: string;
  surfaceSunken: string;
  isDark: boolean;
  palette: string[];
}

export function readChartTokens(): ChartTokens {
  const styles = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;
  const accent = get("--cv-accent", "#0f5c4d");
  const accentSoft = get("--cv-accent-soft", "#e6f2ef");
  const gold = get("--cv-gold", "#a97524");
  const gain = get("--cv-gain", "#136f4a");
  const warning = get("--cv-warning", "#a86207");
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const palette = isDark
    ? ["#38b296", "#dfa74b", "#6fa0c9", "#e07a6d", "#4fc0be", "#a58cd1"]
    : ["#0f5c4d", "#a97524", "#3b6588", "#9e4a3d", "#2c7c7b", "#6e558a"];

  return {
    ink: get("--cv-ink", "#161816"),
    inkMuted: get("--cv-ink-muted", "#5f625d"),
    rule: get("--cv-rule", "#e4dfd4"),
    accent,
    accentSoft,
    gold,
    gain,
    loss: get("--cv-loss", "#b83b2e"),
    warning,
    surfaceRaised: get("--cv-surface-raised", "#ffffff"),
    surfaceSunken: get("--cv-surface-sunken", "#eeebe2"),
    isDark,
    palette,
  };
}
