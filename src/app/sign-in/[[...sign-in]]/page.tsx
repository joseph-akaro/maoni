import { Suspense } from "react";
import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <main className="container" style={{ display: "flex", justifyContent: "center" }}>
      <Suspense>
        <SignIn />
      </Suspense>
    </main>
  );
}
