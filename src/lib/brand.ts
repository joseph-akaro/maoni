// The only place the product name, mark and colours appear (BR-23).
// Name clearance is still open, so a rename must be a change to this file only.

export const BRAND = {
  name: "Sikia",
  wordmark: "sikia",
  primary: "#C2410C",
  ink: "#111111",
  tint: "#FFE8DC",
  background: "#F4F4F2",
  supportEmail: "<to set>",
} as const;

// Mark: light bulb outline with two base lines (option B). viewBox 0 0 100 100,
// stroke width 8, round joins and caps.
export const BRAND_MARK = {
  viewBox: "0 0 100 100",
  strokeWidth: 8,
  paths: [
    "M38 70C38 58 22 52 22 36A28 28 0 1 1 78 36C78 52 62 58 62 70Z",
    "M40 80H60M45 89H55",
  ],
} as const;
