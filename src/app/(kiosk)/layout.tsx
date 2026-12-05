import type { CSSProperties, ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { BRAND } from "@/lib/brand";
import "../globals.css";
import "./kiosk.css";

// Root layout for the kiosk (ingestion plane). Deliberately without Clerk: the
// kiosk never uses the dashboard login (NFR-03) and must start with no network.

export const metadata: Metadata = {
  title: BRAND.name,
  manifest: "/kiosk.webmanifest",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: BRAND.primary,
};

const brandVars = {
  "--brand": BRAND.primary,
  "--ink": BRAND.ink,
  "--tint": BRAND.tint,
  "--bg": BRAND.background,
} as CSSProperties;

export default function KioskRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="kiosk-body" style={brandVars}>
        {children}
      </body>
    </html>
  );
}
