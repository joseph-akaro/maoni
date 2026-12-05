import { getConfig } from "@/lib/config";
import { listDevices } from "@/modules/devices/service";
import type { DeviceHealth } from "@/modules/devices/types";
import { listLocations } from "@/modules/locations/service";
import { listSurveys } from "@/modules/surveys/service";
import { ActionForm } from "../_components/ActionForm";
import { AdminOnly, loadPrincipal } from "../_lib/principal";
import { createDeviceAction, newPairingCodeAction, revokeDeviceAction } from "./actions";
import { PairingForm } from "./PairingForm";

export const dynamic = "force-dynamic";

const HEALTH: Record<DeviceHealth, { label: string; tone: string }> = {
  online: { label: "Online", tone: "published" },
  silent: { label: "Silent", tone: "warning" },
  never_seen: { label: "Paired, not seen yet", tone: "" },
  awaiting_pairing: { label: "Waiting for pairing", tone: "" },
  code_expired: { label: "Code expired", tone: "" },
  revoked: { label: "Revoked", tone: "archived" },
};

export default async function DevicesPage() {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  if (principal.role !== "ADMIN") return <AdminOnly />;

  const [devices, locations, surveys] = await Promise.all([
    listDevices(principal),
    listLocations(principal),
    listSurveys(principal),
  ]);
  const usableSurveys = surveys.filter((s) => s.status !== "ARCHIVED");
  const kioskUrl = new URL("/k", getConfig().APP_URL).toString();

  return (
    <>
      <h1>Devices</h1>
      <p className="muted">Tablets and phones that collect responses. Each shows one survey for one location.</p>

      <div className="card">
        <h2>Add a device</h2>
        {locations.length === 0 || usableSurveys.length === 0 ? (
          <p className="muted">Add a location and a survey first.</p>
        ) : (
          <PairingForm action={createDeviceAction} submitLabel="Add and get pairing code" kioskUrl={kioskUrl}>
            <input className="input" name="name" placeholder="e.g. Reception tablet" required maxLength={80} aria-label="Device name" />
            <select className="input" name="locationId" required aria-label="Location" defaultValue="">
              <option value="" disabled>
                Location…
              </option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <select className="input" name="surveyId" required aria-label="Survey" defaultValue="">
              <option value="" disabled>
                Survey…
              </option>
              {usableSurveys.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.publishedVersion ? "" : " (not published yet)"}
                </option>
              ))}
            </select>
          </PairingForm>
        )}
      </div>

      <div className="card">
        <h2>All devices</h2>
        {devices.length === 0 ? (
          <p className="muted">No devices yet.</p>
        ) : (
          <ul className="list">
            {devices.map((device) => {
              const status = HEALTH[device.health];
              return (
                <li key={device.id} className="list-row column">
                  <span className="form-row">
                    <strong>{device.name}</strong>
                    <span className={`badge ${status.tone}`}>{status.label}</span>
                  </span>
                  <span className="muted small">
                    {device.location.name} · {device.survey.name}
                    {device.lastSeenAt && ` · last seen ${device.lastSeenAt.toLocaleString()}`}
                    {device.status === "paired" && ` · waiting to sync: ${device.queueDepth}`}
                    {device.appVersion && ` · app ${device.appVersion}`}
                  </span>
                  {device.status !== "revoked" && (
                    <span className="form-row">
                      <PairingForm action={newPairingCodeAction} submitLabel="New pairing code" variant="secondary" kioskUrl={kioskUrl}>
                        <input type="hidden" name="deviceId" value={device.id} />
                      </PairingForm>
                      <ActionForm
                        action={revokeDeviceAction}
                        submitLabel="Revoke"
                        variant="danger"
                        confirmMessage={`Revoke ${device.name}? It will stop collecting immediately.`}
                      >
                        <input type="hidden" name="deviceId" value={device.id} />
                      </ActionForm>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
