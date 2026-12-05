"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { BrandMark } from "@/components/BrandMark";
import { BRAND } from "@/lib/brand";
import { KioskClient, type KioskState } from "../_lib/client";
import { createIdbStore, requestPersistentStorage } from "../_lib/idb-store";
import { uuid } from "../_lib/uuid";
import { StaffPanel } from "./StaffPanel";
import { SurveyRunner } from "./SurveyRunner";

const SYNC_EVERY_MS = 60_000;
const HEARTBEAT_EVERY_MS = 5 * 60_000;
const SURVEY_REFRESH_EVERY_MS = 10 * 60_000;

// One client per page, created on first use in the browser only.
let singleton: KioskClient | null = null;
function kiosk(): KioskClient {
  singleton ??= new KioskClient({ store: createIdbStore(), fetch: (url, init) => fetch(url, init), uuid });
  return singleton;
}

const SERVER_STATE: KioskState = {
  status: "loading",
  unavailableReason: null,
  device: null,
  survey: null,
  pending: 0,
  syncing: false,
  lastSyncAt: null,
  lastSyncFailed: false,
  rejected: 0,
};

export function KioskApp() {
  const state = useSyncExternalStore(
    (listener) => kiosk().subscribe(listener),
    () => kiosk().getState(),
    () => SERVER_STATE,
  );
  const [staffOpen, setStaffOpen] = useState(false);

  useEffect(() => {
    const client = kiosk();
    void client.start();
    void requestPersistentStorage();
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/kiosk-sw.js", { scope: "/k" }).catch(() => {
        // Without the service worker the kiosk still works while the page stays open.
      });
    }
    // Send on reconnect, when the screen wakes, and on a timer (CLAUDE.md section 8).
    const catchUp = () => {
      void client.refreshSurvey();
      // Report the queue size after sending, not while the send is in flight.
      void client.flush().then(() => client.heartbeat());
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") catchUp();
    };
    window.addEventListener("online", catchUp);
    document.addEventListener("visibilitychange", onVisible);
    const timers = [
      setInterval(() => void client.flush(), SYNC_EVERY_MS),
      setInterval(() => void client.heartbeat(true), HEARTBEAT_EVERY_MS),
      setInterval(() => void client.refreshSurvey(), SURVEY_REFRESH_EVERY_MS),
    ];
    return () => {
      window.removeEventListener("online", catchUp);
      document.removeEventListener("visibilitychange", onVisible);
      timers.forEach(clearInterval);
    };
  }, []);

  const openStaff = () => setStaffOpen(true);
  const panel = staffOpen ? <StaffPanel client={kiosk()} state={state} onClose={() => setStaffOpen(false)} /> : null;

  if (state.status === "ready" && state.survey) {
    return (
      <>
        <SurveyRunner
          key={state.survey.survey.versionId}
          kiosk={state.survey}
          onSubmit={(versionId, answers) => kiosk().submit(versionId, answers)}
          onStaff={openStaff}
        />
        {panel}
      </>
    );
  }

  return (
    <div className="kiosk">
      <PlatformHeader onStaff={openStaff} />
      <main className="kiosk-main">
        {state.status === "unpaired" ? (
          <PairingScreen pending={state.pending} onPair={(code) => kiosk().pair(code)} />
        ) : state.status === "unavailable" ? (
          <Message title={state.unavailableReason === "offline" ? "Waiting for a connection" : "Survey not available"}>
            {state.unavailableReason === "offline"
              ? "Connect this device to the internet once so it can download its survey."
              : "This device's survey is not published. Ask an admin to publish it."}
          </Message>
        ) : (
          <Message title="Starting…" />
        )}
      </main>
      {panel}
    </div>
  );
}

function PlatformHeader({ onStaff }: { onStaff: () => void }) {
  const tap = useSecretTap(onStaff);
  return (
    <header className="kiosk-header platform" onClick={tap}>
      <span className="kiosk-brand">
        <BrandMark size={32} color="#fff" />
        <span className="wordmark">{BRAND.wordmark}</span>
      </span>
    </header>
  );
}

function Message({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="kiosk-message">
      <h1>{title}</h1>
      {children ? <p>{children}</p> : null}
    </section>
  );
}

function PairingScreen({ pending, onPair }: { pending: number; onPair: (code: string) => Promise<string | null> }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(await onPair(code));
    setBusy(false);
  }

  return (
    <section className="kiosk-message">
      <h1>Pair this device</h1>
      <p>In the dashboard, open Devices, add this device, and type the code shown there.</p>
      <form className="pair-form" onSubmit={submit}>
        <input
          className="pair-input"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ABC234"
          aria-label="Pairing code"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={9}
          inputMode="text"
        />
        <button className="kiosk-button primary" disabled={busy || code.trim().length < 6}>
          {busy ? "Pairing…" : "Pair"}
        </button>
      </form>
      {error ? (
        <p className="kiosk-error" role="alert">
          {error}
        </p>
      ) : null}
      {pending > 0 ? (
        <p className="small">
          {pending} saved {pending === 1 ? "response is" : "responses are"} waiting and will be sent once paired.
        </p>
      ) : null}
      <p className="small">
        <a href="/k/help">Setting up a kiosk</a>
      </p>
    </section>
  );
}

// Staff open the panel by tapping the header five times within three seconds:
// invisible to respondents, no extra button to press by accident.
export function useSecretTap(onOpen: () => void): () => void {
  const taps = useRef<number[]>([]);
  return () => {
    const now = performance.now();
    taps.current = [...taps.current.filter((t) => now - t < 3_000), now];
    if (taps.current.length >= 5) {
      taps.current = [];
      onOpen();
    }
  };
}
