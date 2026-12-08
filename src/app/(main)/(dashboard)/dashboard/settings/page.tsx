import Link from "next/link";
import { getCurrentOrganization, MIN_SAMPLE_LIMITS } from "@/modules/organizations/service";
import { ActionForm } from "../_components/ActionForm";
import { AdminOnly, loadPrincipal } from "../_lib/principal";
import { setFreeTextAction, setMinSampleAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  if (loaded.principal.role !== "ADMIN") return <AdminOnly />;
  const organization = await getCurrentOrganization(loaded.principal);

  return (
    <>
      <h1>Settings</h1>
      <div className="card">
        <h2>Review</h2>
        <p className="muted">
          <Link href="/dashboard/held-aside">Held-aside responses</Link>: release or delete suspicious submissions.
          <br />
          <Link href="/dashboard/audit">Audit log</Link>: sensitive actions in your organisation.
        </p>
      </div>
      <div className="card">
        <h2>Free-text questions</h2>
        <p className="muted">
          Off by default. When on, surveys can include an optional short-text question. Phone numbers, emails and
          ID-like numbers in answers are detected and masked; only admins can reveal them, and every reveal is recorded.
        </p>
        <ActionForm action={setFreeTextAction} submitLabel="Save">
          <label className="check">
            <input type="checkbox" name="enabled" defaultChecked={organization.freeTextEnabled} />
            Allow free-text questions
          </label>
        </ActionForm>
      </div>
      <div className="card">
        <h2>Small-sample warning</h2>
        <p className="muted">
          Scores based on fewer answers than this are marked &ldquo;small sample&rdquo;, and locations below it are flagged
          in comparisons. The default is 30.
        </p>
        <ActionForm action={setMinSampleAction} submitLabel="Save">
          <label className="check">
            Minimum answers{" "}
            <input
              className="input number"
              type="number"
              name="minSampleSize"
              min={MIN_SAMPLE_LIMITS.min}
              max={MIN_SAMPLE_LIMITS.max}
              step={1}
              required
              defaultValue={organization.minSampleSize}
            />
          </label>
        </ActionForm>
      </div>
    </>
  );
}
