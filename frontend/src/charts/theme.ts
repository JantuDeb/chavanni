export interface ChartTokens {
  ink: string;
  inkMuted: string;
  rule: string;
  accent: string;
  gain: string;
  loss: string;
  surfaceRaised: string;
}

export function readChartTokens(): ChartTokens {
  const styles = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;
  return {
    ink: get("--cv-ink", "#1A1A1A"),
    inkMuted: get("--cv-ink-muted", "#6B6B6B"),
    rule: get("--cv-rule", "#E4E1DA"),
    accent: get("--cv-accent", "#2F5D8A"),
    gain: get("--cv-gain", "#1B6B3A"),
    loss: get("--cv-loss", "#A63429"),
    surfaceRaised: get("--cv-surface-raised", "#FFFFFF"),
  };
}
