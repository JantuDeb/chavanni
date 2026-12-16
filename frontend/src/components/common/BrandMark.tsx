import React from "react";

export interface BrandMarkProps {
  size?: number;
  className?: string;
}

/**
 * Custom SVG scalloped octagonal Chavanni coin emblem.
 * Sovereign Emerald body with Burnished Brass inner octagonal ring and crisp ₹ glyph.
 */
export const BrandMark: React.FC<BrandMarkProps> = ({ size = 28, className = "" }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {/* Scalloped 8-lobe vintage Chavanni coin silhouette */}
      <path
        d="M16 1.5C17.8 1.5 19.3 2.5 20.6 3.3C22 2.9 23.7 3.4 24.9 4.6C26.1 5.8 26.6 7.5 26.2 8.9C27 10.2 28 11.7 28 13.5C28 15.1 27.3 16.4 26.7 17.5C27.3 18.6 28 19.9 28 21.5C28 23.3 26.8 24.7 25.5 25.5C25.9 26.9 25.3 28.4 24.1 29.4C22.8 30.5 21 30.7 19.6 30.1C18.5 30.7 17.3 31.2 16 31.2C14.7 31.2 13.5 30.7 12.4 30.1C11 30.7 9.2 30.5 7.9 29.4C6.7 28.4 6.1 26.9 6.5 25.5C5.2 24.7 4 23.3 4 21.5C4 19.9 4.7 18.6 5.3 17.5C4.7 16.4 4 15.1 4 13.5C4 11.7 5 10.2 5.8 8.9C5.4 7.5 5.9 5.8 7.1 4.6C8.3 3.4 10 2.9 11.4 3.3C12.7 2.5 14.2 1.5 16 1.5Z"
        fill="var(--cv-accent)"
      />
      {/* Inner burnished brass ring */}
      <circle
        cx="16"
        cy="16.2"
        r="10.2"
        stroke="var(--cv-gold)"
        strokeWidth="1.2"
        strokeOpacity="0.85"
      />
      {/* Crisp ₹ emblem */}
      <path
        d="M12.2 11.2H19.8M12.2 14.4H19.8M12.2 11.2H15.2C16.9 11.2 18.1 12.2 18.1 13.8C18.1 15.6 16.7 16.7 14.6 16.7H12.4L18.4 22.3"
        stroke="var(--cv-accent-ink)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
