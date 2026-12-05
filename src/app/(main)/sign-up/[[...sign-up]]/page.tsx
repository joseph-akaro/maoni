import { Suspense } from "react";
import { SignUp } from "@clerk/nextjs";

export default function SignUpPage() {
  return (
    <main className="container" style={{ display: "flex", justifyContent: "center" }}>
      <Suspense>
        <SignUp />
      </Suspense>
    </main>
  );
}
