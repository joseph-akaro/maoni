"use client";

import { useActionState } from "react";
import { revealAction, type RevealState } from "./actions";

// Admin-only: shows the unmasked text in place. Every reveal is audited on the server.
export function RevealButton({ answerId }: { answerId: string }) {
  const [state, formAction, pending] = useActionState<RevealState, FormData>(revealAction, { status: "idle" });
  if (state.text !== undefined) {
    return (
      <div className="revealed">
        <span className="badge warning">revealed</span> {state.text}
      </div>
    );
  }
  return (
    <form action={formAction} className="inline">
      <input type="hidden" name="answerId" value={answerId} />
      <button className="link" disabled={pending} title="Shows the hidden details. This is recorded in the audit log.">
        {pending ? "Revealing…" : "Reveal"}
      </button>
      {state.status === "error" ? (
        <span role="status" className="error">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
