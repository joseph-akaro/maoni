import type { ReactNode } from "react";
import Link from "next/link";
import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import { Wordmark } from "@/components/BrandMark";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="header">
        <nav className="nav">
          <Link href="/dashboard" aria-label="Overview">
            <Wordmark />
          </Link>
          <Link href="/dashboard/results">Results</Link>
          <Link href="/dashboard/compare">Compare</Link>
          <Link href="/dashboard/times">When</Link>
          <Link href="/dashboard/comments">Comments</Link>
          <Link href="/dashboard/locations">Locations</Link>
          <Link href="/dashboard/surveys">Surveys</Link>
          <Link href="/dashboard/devices">Devices</Link>
          <Link href="/dashboard/settings">Settings</Link>
        </nav>
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <OrganizationSwitcher hidePersonal afterCreateOrganizationUrl="/dashboard" afterSelectOrganizationUrl="/dashboard" />
          <UserButton />
        </div>
      </header>
      <main className="container">{children}</main>
    </>
  );
}
