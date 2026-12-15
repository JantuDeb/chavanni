import React from "react";

export function formatIndianNumber(
  num: number,
  options: { decimals?: number; compact?: boolean } = {}
): string {
  const decimals = options.decimals ?? 0;
  const abs = Math.abs(num);

  if (options.compact) {
    if (abs >= 1e7) {
      return `${(abs / 1e7).toFixed(2)} Cr`;
    }
    if (abs >= 1e5) {
      return `${(abs / 1e5).toFixed(2)} L`;
    }
  }

  return abs.toLocaleString("en-IN", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export interface MoneyProps {
  value: string | number | null | undefined;
  privacy: boolean;
  compact?: boolean;
  decimals?: number;
  signed?: boolean;
  showArrow?: boolean;
  pct?: string | number | null;
  currency?: "INR" | "USD";
  className?: string;
}

export const Money: React.FC<MoneyProps> = ({
  value,
  privacy,
  compact = false,
  decimals = 0,
  signed = false,
  showArrow = false,
  pct,
  currency = "INR",
  className = "",
}) => {
  if (value === null || value === undefined || value === "") {
    return (
      <span className={`text-[var(--cv-ink-muted)] ${className}`} title="Price or value unavailable">
        —
      </span>
    );
  }

  const num = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(num)) {
    return <span className={`text-[var(--cv-ink-muted)] ${className}`}>—</span>;
  }

  const symbol = currency === "USD" ? "$" : "₹";
  const isPos = num > 0.0001;
  const isNeg = num < -0.0001;

  const pctNum =
    pct !== null && pct !== undefined && pct !== "" ? Number(pct) : null;
  const pctStr =
    pctNum !== null && Number.isFinite(pctNum)
      ? ` (${pctNum > 0 ? "+" : pctNum < 0 ? "−" : ""}${Math.abs(pctNum).toFixed(1)}%)`
      : "";

  const toneClass = signed
    ? isPos
      ? "text-[var(--cv-gain)]"
      : isNeg
      ? "text-[var(--cv-loss)]"
      : "text-[var(--cv-ink-muted)]"
    : "";

  const arrow = showArrow ? (isPos ? "▲ " : isNeg ? "▼ " : "") : "";

  if (privacy) {
    return (
      <span
        className={`inline-block font-mono-code ${toneClass} ${className}`}
        aria-label="amount hidden"
      >
        {arrow}
        {symbol} •••••
        {pctStr}
      </span>
    );
  }

  const signPrefix = signed ? (isPos ? "+" : isNeg ? "−" : "") : isNeg ? "−" : "";
  const formatted = formatIndianNumber(num, { decimals, compact });

  return (
    <span className={`${toneClass} ${className}`}>
      {arrow}
      {signPrefix}
      {symbol}
      {formatted}
      {pctStr}
    </span>
  );
};

export interface ReturnBadgeProps {
  kind: "TWR" | "XIRR";
  ratePct: string | null | undefined;
  annualised?: boolean;
  compact?: boolean;
}

export const ReturnBadge: React.FC<ReturnBadgeProps> = ({
  kind,
  ratePct,
  annualised = true,
  compact = false,
}) => {
  if (ratePct === null || ratePct === undefined || ratePct === "") {
    return <span className="text-[var(--cv-ink-muted)]">—</span>;
  }
  const num = Number(ratePct);
  const pos = num > 0;
  const neg = num < 0;
  const tone = pos
    ? "text-[var(--cv-gain)]"
    : neg
    ? "text-[var(--cv-loss)]"
    : "text-[var(--cv-ink-muted)]";
  const glyph = pos ? "▲ " : neg ? "▼ " : "";
  const sign = pos ? "+" : neg ? "−" : "";
  const subLabel = kind === "TWR" ? "portfolio" : "your money";

  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className={`font-semibold ${tone}`}>
        {glyph}
        {sign}
        {Math.abs(num).toFixed(1)}%
        {annualised ? " p.a." : ""}
      </span>
      {!compact && (
        <span className="text-[11px] text-[var(--cv-ink-muted)]">
          {kind} · {subLabel}
        </span>
      )}
    </span>
  );
};
