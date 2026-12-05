import "server-only";
import type { ReactNode } from "react";
import { requirePrincipal } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import type { Principal } from "@/lib/tenancy";

// For pages: either a Principal, or a card explaining why there isn't one yet
// (no organisation selected, organisation still syncing, suspended).
export async function loadPrincipal(): Promise<{ principal: Principal } | { blocked: ReactNode }> {
  try {
    return { principal: await requirePrincipal() };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return {
      blocked: (
        <div className="card">
          <h2>{error.code === "NO_ORGANIZATION" ? "Create your organisation" : "Almost there"}</h2>
          <p className="muted">{error.message}</p>
        </div>
      ),
    };
  }
}

export function AdminOnly() {
  return (
    <div className="card">
      <p className="muted">Only organisation admins can see this page.</p>
    </div>
  );
}
