import { REPORTING_TIME_ZONE } from "@/modules/analytics/service";
import { AUDIT_ACTIONS, listAuditLog, type AuditAction } from "@/modules/audit/service";
import { AdminOnly, loadPrincipal } from "../_lib/principal";
import { getUserLabels } from "../_lib/users";

export const dynamic = "force-dynamic";

const LIMIT = 200;

const LABELS: Record<AuditAction, string> = {
  [AUDIT_ACTIONS.ORGANIZATION_CREATED]: "Organisation created",
  [AUDIT_ACTIONS.ORGANIZATION_DELETED_IN_CLERK]: "Organisation deleted",
  [AUDIT_ACTIONS.PLAN_CHANGED]: "Plan changed",
  [AUDIT_ACTIONS.TENANT_SUSPENDED]: "Organisation suspended",
  [AUDIT_ACTIONS.BRANDING_DISABLED]: "Branding turned off",
  [AUDIT_ACTIONS.DEVICE_REVOKED]: "Device revoked",
  [AUDIT_ACTIONS.RESPONSE_RELEASED]: "Held-aside response released",
  [AUDIT_ACTIONS.RESPONSE_DELETED]: "Response deleted",
  [AUDIT_ACTIONS.MASKED_TEXT_REVEALED]: "Hidden details revealed",
};

const isKnown = (action: string): action is AuditAction => action in LABELS;

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORTING_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export default async function AuditPage() {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  if (principal.role !== "ADMIN") return <AdminOnly />;

  const entries = await listAuditLog(principal, LIMIT);
  const names = await getUserLabels([...new Set(entries.filter((e) => e.actorType === "user").map((e) => e.actorId))]);
  const actor = (e: (typeof entries)[number]) =>
    e.actorType === "user" ? (names.get(e.actorId) ?? e.actorId) : e.actorType === "operator" ? "Sikia staff" : "System";

  return (
    <>
      <h1>Audit log</h1>
      <p className="muted">
        Sensitive actions in your organisation, newest first: device revocations, released and deleted responses,
        revealed details, plan and status changes. Times in East Africa Time.
      </p>
      <div className="card">
        {entries.length === 0 ? (
          <p className="muted">Nothing recorded yet.</p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">What</th>
                <th scope="col">Target</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td>{timeFormat.format(e.createdAt)}</td>
                  <td>{actor(e)}</td>
                  <td>{isKnown(e.action) ? LABELS[e.action] : e.action}</td>
                  <td className="muted small">
                    {e.targetType} {e.targetId.slice(0, 8)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {entries.length === LIMIT ? <p className="muted small">Showing the newest {LIMIT} entries.</p> : null}
      </div>
    </>
  );
}
