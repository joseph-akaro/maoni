import { BRAND, BRAND_MARK } from "@/lib/brand";

export function BrandMark({ size = 28, color = BRAND.primary }: { size?: number; color?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={BRAND_MARK.viewBox}
      fill="none"
      stroke={color}
      strokeWidth={BRAND_MARK.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {BRAND_MARK.paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export function Wordmark() {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <BrandMark />
      <span style={{ fontWeight: 600, letterSpacing: "-0.03em", fontSize: 22, color: BRAND.ink }}>{BRAND.wordmark}</span>
    </span>
  );
}
