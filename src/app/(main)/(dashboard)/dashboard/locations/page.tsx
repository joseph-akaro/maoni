import { listLocations, listMemberAccess } from "@/modules/locations/service";
import { ActionForm } from "../_components/ActionForm";
import { getUserLabels } from "../_lib/users";
import { loadPrincipal } from "../_lib/principal";
import { createLocationAction, deleteLocationAction, renameLocationAction, setMemberLocationsAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function LocationsPage() {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  const isAdmin = principal.role === "ADMIN";
  const locations = await listLocations(principal);
  const access = isAdmin ? await listMemberAccess(principal) : [];
  const members = access.filter((m) => m.role === "MEMBER");
  const labels = await getUserLabels(members.map((m) => m.clerkUserId));

  return (
    <>
      <h1>Locations</h1>
      <p className="muted">Branches, clinics or departments. Each location pairs its own devices.</p>

      {isAdmin && (
        <div className="card">
          <h2>Add a location</h2>
          <ActionForm action={createLocationAction} submitLabel="Add location">
            <input className="input" name="name" placeholder="e.g. Westlands branch" required maxLength={120} aria-label="Location name" />
          </ActionForm>
        </div>
      )}

      <div className="card">
        <h2>{isAdmin ? "All locations" : "Your locations"}</h2>
        {locations.length === 0 ? (
          <p className="muted">{isAdmin ? "No locations yet." : "No locations have been assigned to you yet."}</p>
        ) : (
          <ul className="list">
            {locations.map((location) => (
              <li key={location.id} className="list-row">
                {isAdmin ? (
                  <>
                    <ActionForm action={renameLocationAction} submitLabel="Rename" variant="secondary">
                      <input type="hidden" name="locationId" value={location.id} />
                      <input className="input" name="name" defaultValue={location.name} required maxLength={120} aria-label="Location name" />
                    </ActionForm>
                    <ActionForm
                      action={deleteLocationAction}
                      submitLabel="Delete"
                      variant="danger"
                      confirmMessage={`Delete ${location.name}?`}
                    >
                      <input type="hidden" name="locationId" value={location.id} />
                    </ActionForm>
                  </>
                ) : (
                  <span>{location.name}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {isAdmin && (
        <div className="card">
          <h2>Member access</h2>
          <p className="muted">
            Members see results only for the locations ticked here. Admins always see everything. Invite people from
            the organisation menu at the top.
          </p>
          {members.length === 0 ? (
            <p className="muted">No members yet.</p>
          ) : (
            <ul className="list">
              {members.map((member) => (
                <li key={member.clerkUserId} className="list-row column">
                  <strong>{labels.get(member.clerkUserId)}</strong>
                  <ActionForm action={setMemberLocationsAction} submitLabel="Save access" variant="secondary">
                    <input type="hidden" name="clerkUserId" value={member.clerkUserId} />
                    <span className="checks">
                      {locations.map((location) => (
                        <label key={location.id} className="check">
                          <input
                            type="checkbox"
                            name="locationIds"
                            value={location.id}
                            defaultChecked={member.locationIds.includes(location.id)}
                          />
                          {location.name}
                        </label>
                      ))}
                    </span>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
