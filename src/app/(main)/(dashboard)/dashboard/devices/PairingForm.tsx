"use client";

import { useActionState, type ReactNode } from "react";
import type { PairingState } from "./actions";

type Props = {
  action: (state: PairingState, form: FormData) => Promise<PairingState>;
  submitLabel: string;
  variant?: "primary" | "secondary";
  kioskUrl: string;
  children?: ReactNode;
};

// Shows the pairing code once, large, with where to type it and when it expires.
export function PairingForm({ action, submitLabel, variant = "primary", kioskUrl, children }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  return (
    <form action={formAction} className="form-row">
      {children}
      <button type="submit" className={`button ${variant}`} disabled={pending}>
        {pending ? "Working…" : submitLabel}
      </button>
      {state.status === "error" && (
        <span role="status" className="error">
          {state.message}
        </span>
      )}
      {state.pairing && (
        <div className="pairing" role="status">
          <span className="muted small">
            On the tablet, open <strong>{kioskUrl}</strong> and enter:
          </span>
          <code className="pairing-code">{state.pairing.code}</code>
          <span className="muted small">
            Works once, until {new Date(state.pairing.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. It
            won&apos;t be shown again.
          </span>
        </div>
      )}
    </form>
  );
}
