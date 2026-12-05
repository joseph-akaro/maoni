import { getCurrentOrganization } from "@/modules/organizations/service";
import { ActionForm } from "../_components/ActionForm";
import { AdminOnly, loadPrincipal } from "../_lib/principal";
import { setFreeTextAction } from "./actions";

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
    </>
  );
}
