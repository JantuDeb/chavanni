export interface ChartTokens {
  ink: string;
  inkMuted: string;
  rule: string;
  accent: string;
  gain: string;
  loss: string;
  warning: string;
  surfaceRaised: string;
  surfaceSunken: string;
  palette: string[];
}

export function readChartTokens(): ChartTokens {
  const styles = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;
  const accent = get("--cv-accent", "#2F5D8A");
  const gain = get("--cv-gain", "#1B6B3A");
  const warning = get("--cv-warning", "#9A5B08");
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const palette = isDark
    ? [accent, gain, warning, "#9d8fd9", "#52b6b6", "#d9826c"]
    : [accent, gain, warning, "#6b5ca5", "#2d8a8a", "#b05a46"];

  return {
    ink: get("--cv-ink", "#1A1A1A"),
    inkMuted: get("--cv-ink-muted", "#6B6B6B"),
    rule: get("--cv-rule", "#E4E1DA"),
    accent,
    gain,
    loss: get("--cv-loss", "#A63429"),
    warning,
    surfaceRaised: get("--cv-surface-raised", "#FFFFFF"),
    surfaceSunken: get("--cv-surface-sunken", "#F3F1EB"),
    palette,
  };
}
