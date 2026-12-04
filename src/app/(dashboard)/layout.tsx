import type { ReactNode } from "react";
import { OrganizationSwitcher, UserButton } from "@clerk/nextjs";
import { Wordmark } from "@/components/BrandMark";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="header">
        <Wordmark />
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <OrganizationSwitcher hidePersonal afterCreateOrganizationUrl="/dashboard" afterSelectOrganizationUrl="/dashboard" />
          <UserButton />
        </div>
      </header>
      <main className="container">{children}</main>
    </>
  );
}
