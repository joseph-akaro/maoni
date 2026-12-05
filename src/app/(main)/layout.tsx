import type { CSSProperties, ReactNode } from "react";
import type { Metadata } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { BRAND } from "@/lib/brand";
import "../globals.css";

export const metadata: Metadata = {
  title: BRAND.name,
  description: `${BRAND.name}: anonymous customer feedback on tablets, phones and the web.`,
};

const brandVars = {
  "--brand": BRAND.primary,
  "--ink": BRAND.ink,
  "--tint": BRAND.tint,
  "--bg": BRAND.background,
} as CSSProperties;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <ClerkProvider>
      <html lang="en">
        <body style={brandVars}>{children}</body>
      </html>
    </ClerkProvider>
  );
}
