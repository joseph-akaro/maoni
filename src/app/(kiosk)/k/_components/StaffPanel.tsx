"use client";

import { useState } from "react";
import type { KioskClient, KioskState } from "../_lib/client";
import { KIOSK_APP_VERSION } from "../_lib/types";

// Hidden staff view: how many responses are still on the device and when it
// last reached the server (CLAUDE.md section 8: "hidden unsynced count for staff").

export function StaffPanel({ client, state, onClose }: { client: KioskClient; state: KioskState; onClose: () => void }) {
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const device = state.survey?.device;
  const lastSync = state.lastSyncAt ? new Date(state.lastSyncAt).toLocaleTimeString() : "not yet";

  return (
    <div className="staff-backdrop" role="dialog" aria-modal="true" aria-label="Staff panel">
      <section className="staff-panel">
        <h2>Staff panel</h2>
        <dl>
          <dt>Device</dt>
          <dd>{device ? `${device.name} · ${device.locationName}` : state.device ? "Paired" : "Not paired"}</dd>
          <dt>Waiting to send</dt>
          <dd>
            <strong>{state.pending}</strong> {state.pending === 1 ? "response" : "responses"}
            {state.syncing ? " (sending…)" : ""}
          </dd>
          <dt>Last sent</dt>
          <dd>
            {lastSync}
            {state.lastSyncFailed ? " · last try failed, will retry" : ""}
          </dd>
          {state.rejected > 0 ? (
            <>
              <dt>Refused by server</dt>
              <dd>{state.rejected} since this screen opened</dd>
            </>
          ) : null}
          <dt>Connection</dt>
          <dd>{typeof navigator !== "undefined" && navigator.onLine ? "Online" : "Offline"}</dd>
          <dt>App version</dt>
          <dd>{KIOSK_APP_VERSION}</dd>
        </dl>
        <div className="staff-actions">
          <button className="kiosk-button primary" onClick={() => void client.flush().then(() => client.heartbeat())} disabled={!state.device}>
            Send now
          </button>
          <button className="kiosk-button ghost" onClick={() => void client.refreshSurvey(true)} disabled={!state.device}>
            Check for survey updates
          </button>
          <a className="kiosk-button ghost" href="/k/help">
            Help
          </a>
          {state.device ? (
            <button
              className="kiosk-button danger"
              onClick={() => {
                if (!confirmUnpair) return setConfirmUnpair(true);
                void client.unpair().then(onClose);
              }}
            >
              {confirmUnpair
                ? `Tap again to unpair${state.pending > 0 ? ` (${state.pending} waiting will be kept)` : ""}`
                : "Unpair this device"}
            </button>
          ) : null}
          <button className="kiosk-button ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </section>
    </div>
  );
}
