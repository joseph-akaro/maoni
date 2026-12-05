// Likely personal details in free text (BR-09): emails, phone numbers and
// ID-like numbers. Detection is deliberately generous: a false positive only
// hides text until an admin reveals it; a miss shows someone's details.

const PATTERNS: readonly RegExp[] = [
  // Email addresses.
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g,
  // Phone and ID-like numbers: 7 or more digits, allowing a leading + and
  // spaces, dots, dashes or brackets between groups (0712 345 678, +256-772-123456).
  /\+?\d(?:[\s.()-]*\d){6,}/g,
  // Ugandan NIN style: two letters then twelve letters or digits, at least one a digit
  // (so a shouted fourteen-letter word is not caught).
  /\b[A-Z]{2}(?=[0-9A-Z]*\d)[0-9A-Z]{12}\b/g,
];

export const MASK = "•••";

export function containsPii(text: string): boolean {
  return PATTERNS.some((pattern) => new RegExp(pattern.source).test(text));
}

// For display: replaces each likely personal detail with a fixed mask.
export function maskPii(text: string): string {
  return PATTERNS.reduce((masked, pattern) => masked.replace(new RegExp(pattern.source, "g"), MASK), text);
}
