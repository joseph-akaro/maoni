import { BRAND } from "@/lib/brand";

export const dynamic = "force-static";

// Web app manifest for the kiosk PWA, built from the one brand config (BR-23).
export function GET(): Response {
  const manifest = {
    name: `${BRAND.name} kiosk`,
    short_name: BRAND.name,
    start_url: "/k",
    scope: "/k",
    display: "fullscreen",
    orientation: "any",
    background_color: "#ffffff",
    theme_color: BRAND.primary,
    icons: [{ src: "/kiosk-icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" }],
  };
  return Response.json(manifest, { headers: { "content-type": "application/manifest+json" } });
}
