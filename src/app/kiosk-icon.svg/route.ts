import { BRAND, BRAND_MARK } from "@/lib/brand";

export const dynamic = "force-static";

// App icon: the platform mark in white on the brand colour, with padding for
// maskable crops. Platform artwork may be SVG; customer logos may not.
export function GET(): Response {
  const paths = BRAND_MARK.paths.map((d) => `<path d="${d}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${BRAND.primary}"/><g transform="translate(20 20) scale(0.6)" fill="none" stroke="#fff" stroke-width="${BRAND_MARK.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
  return new Response(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
}
