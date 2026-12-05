import { Suspense } from "react";
import Link from "next/link";
import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import { Wordmark } from "@/components/BrandMark";
import { BRAND } from "@/lib/brand";

export default function HomePage() {
  return (
    <main>
      <header className="header">
        <Wordmark />
        <nav style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <Suspense>
            <Show when="signed-out">
              <SignInButton />
              <SignUpButton />
            </Show>
            <Show when="signed-in">
              <Link href="/dashboard">Dashboard</Link>
              <UserButton />
            </Show>
          </Suspense>
        </nav>
      </header>
      <section className="container">
        <h1>Hear every customer, at every location.</h1>
        <p className="muted">
          {BRAND.name} collects anonymous feedback on a tablet or QR code at the counter and shows which location needs
          attention.
        </p>
        <Link className="button" href="/sign-up">
          Start a free pilot
        </Link>
      </section>
    </main>
  );
}
