import { REPORTING_TIME_ZONE } from "@/modules/analytics/service";
import { listHeldAside, MAX_HELD_ASIDE } from "@/modules/responses/review";
import { ActionForm } from "../_components/ActionForm";
import { AdminOnly, loadPrincipal } from "../_lib/principal";
import { deleteAction, releaseAction } from "./actions";

export const dynamic = "force-dynamic";

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORTING_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export default async function HeldAsidePage() {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  if (principal.role !== "ADMIN") return <AdminOnly />;
  const { responses, total } = await listHeldAside(principal);

  return (
    <>
      <h1>Held aside</h1>
      <p className="muted">
        Responses that looked suspicious are kept out of every figure and are not billed. Release one to count it (it
        is billed in the month it arrived), or delete it for good. Both are recorded in the audit log.
      </p>
      {responses.length === 0 ? (
        <div className="card">
          <p className="muted">Nothing is held aside.</p>
        </div>
      ) : (
        <>
          {total > responses.length ? (
            <p className="muted small">
              Showing the newest {MAX_HELD_ASIDE} of {total}.
            </p>
          ) : null}
          {responses.map((r) => (
            <section className="card" key={r.id}>
              <p className="muted small">
                Received {timeFormat.format(r.receivedAt)} · {r.locationName} · {r.surveyName} ·{" "}
                {r.source === "KIOSK" ? `kiosk${r.deviceName ? ` ${r.deviceName}` : ""}` : "public link"}
              </p>
              <dl className="answers">
                {r.answers.map((a, i) => (
                  <div key={i}>
                    <dt>{a.question}</dt>
                    <dd>{a.value || "—"}</dd>
                  </div>
                ))}
              </dl>
              <div className="form-row">
                <ActionForm action={releaseAction} submitLabel="Release" variant="secondary">
                  <input type="hidden" name="responseId" value={r.id} />
                </ActionForm>
                <ActionForm
                  action={deleteAction}
                  submitLabel="Delete"
                  variant="danger"
                  confirmMessage="Delete this response for good? This cannot be undone."
                >
                  <input type="hidden" name="responseId" value={r.id} />
                </ActionForm>
              </div>
            </section>
          ))}
        </>
      )}
    </>
  );
}
