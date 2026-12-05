"use client";

import { useActionState, type ReactNode } from "react";
import type { ActionState } from "../_lib/action";

type Props = {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  submitLabel: string;
  children?: ReactNode;
  confirmMessage?: string;
  variant?: "primary" | "secondary" | "danger";
  className?: string;
};

export function ActionForm({ action, submitLabel, children, confirmMessage, variant = "primary", className }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  return (
    <form
      action={formAction}
      className={className ?? "form-row"}
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) event.preventDefault();
      }}
    >
      {children}
      <button type="submit" className={`button ${variant}`} disabled={pending}>
        {pending ? "Working…" : submitLabel}
      </button>
      {state.status !== "idle" && (
        <span role="status" className={state.status === "error" ? "error" : "ok"}>
          {state.message}
        </span>
      )}
    </form>
  );
}
