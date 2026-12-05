import {
  KIOSK_APP_VERSION,
  type AnswerValue,
  type BatchItemResult,
  type KioskStore,
  type KioskSurvey,
  type PairedDevice,
} from "./types";

// The kiosk's brain, without any UI: pairing, the survey cache (ETag), the
// offline queue and its sync, and the heartbeat (CLAUDE.md section 8).
// Everything it touches is injected, so the sync rules are unit-tested.
//
// Sync rules:
// - A response is written to the store before the respondent sees "thank you".
// - The queue is sent oldest first in batches; an item is removed only once the
//   server has answered for it (created, duplicate or rejected as invalid).
// - Network errors and server errors keep the queue and retry with exponential
//   backoff plus jitter; a lost reply is harmless because resending is a duplicate.

export const BATCH_SIZE = 50; // the server's batch limit
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;
const HEARTBEAT_MIN_GAP_MS = 60_000;
const SURVEY_MIN_GAP_MS = 60_000;

export type KioskStatus = "loading" | "unpaired" | "unavailable" | "ready";

export type KioskState = {
  status: KioskStatus;
  // Why there is nothing to show: the survey is not published, or there is no
  // connection and no saved copy yet.
  unavailableReason: "not_published" | "offline" | null;
  device: PairedDevice | null;
  survey: KioskSurvey | null;
  pending: number;
  syncing: boolean;
  lastSyncAt: number | null;
  lastSyncFailed: boolean;
  rejected: number;
};

export type KioskDeps = {
  store: KioskStore;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  uuid: () => string;
  baseUrl?: string;
  now?: () => number;
  random?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

// Exponential backoff with jitter: 5 s, 10 s, 20 s ... capped at 5 minutes,
// each multiplied by a random factor in [0.5, 1) so tablets do not retry in step.
export function retryDelay(failures: number, random: () => number): number {
  const exponential = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, failures - 1), RETRY_MAX_MS);
  return exponential * (0.5 + random() * 0.5);
}

export class KioskClient {
  private state: KioskState = {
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
  private readonly listeners = new Set<() => void>();
  private flushing: Promise<void> | null = null;
  private flushAgain = false;
  private failures = 0;
  private retryHandle: unknown = null;
  private lastHeartbeatAt = Number.NEGATIVE_INFINITY;
  private lastReportedDepth: number | null = null;
  private heartbeatInFlight = false;
  private lastSurveyCheckAt = Number.NEGATIVE_INFINITY;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly deps: KioskDeps) {
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  getState = (): KioskState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(patch: Partial<KioskState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private async call(path: string, init: { method: "GET" | "POST"; body?: unknown; etag?: string }, token?: string) {
    const headers: Record<string, string> = {};
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (token) headers.authorization = `Bearer ${token}`;
    if (init.etag) headers["if-none-match"] = init.etag;
    return this.deps.fetch(`${this.deps.baseUrl ?? ""}/api/v1/kiosk/${path}`, {
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  }

  // Loads what the device remembers, shows the saved survey at once, then
  // refreshes and sends anything left over from before a reload.
  async start(): Promise<void> {
    const { store } = this.deps;
    const [device, cached, pending] = await Promise.all([store.getDevice(), store.getSurvey(), store.count()]);
    this.update({
      device,
      survey: cached?.body ?? null,
      pending,
      status: !device ? "unpaired" : cached ? "ready" : "loading",
    });
    if (!device) return;
    await this.refreshSurvey(true);
    await this.flush();
    await this.heartbeat();
  }

  // Returns an error message to show, or null on success.
  async pair(code: string): Promise<string | null> {
    let res: Response;
    try {
      res = await this.call("pair", { method: "POST", body: { code } });
    } catch {
      return "No internet connection. Connect and try again.";
    }
    if (res.status !== 201) return errorMessage(res, "That code did not work. Ask an admin for a new one.");
    const device = (await res.json()) as PairedDevice;
    await this.deps.store.setDevice(device);
    this.update({ device, status: "loading" });
    await this.refreshSurvey(true);
    await this.flush();
    await this.heartbeat(true);
    return null;
  }

  // Staff action. Responses still waiting stay in the queue and are sent once
  // the device is paired again.
  async unpair(): Promise<void> {
    await this.deps.store.setDevice(null);
    await this.deps.store.setSurvey(null);
    this.update({ device: null, survey: null, status: "unpaired", unavailableReason: null });
  }

  // Throttled unless forced: screen wakes and reconnects would otherwise each
  // cost a request, and an unchanged survey is a 304 anyway.
  async refreshSurvey(force = false): Promise<void> {
    const device = this.state.device;
    if (!device) return;
    const now = this.now();
    if (!force && now - this.lastSurveyCheckAt < SURVEY_MIN_GAP_MS) return;
    this.lastSurveyCheckAt = now;
    const cached = await this.deps.store.getSurvey();
    let res: Response;
    try {
      res = await this.call("survey", { method: "GET", etag: cached?.etag }, device.token);
    } catch {
      // Offline: keep showing the saved survey.
      if (!cached) this.update({ status: "unavailable", unavailableReason: "offline" });
      return;
    }
    if (res.status === 401) return this.markUnpaired();
    if (res.status === 304 && cached) {
      this.update({ survey: cached.body, status: "ready", unavailableReason: null });
      return;
    }
    if (res.status === 404) {
      await this.deps.store.setSurvey(null);
      this.update({ survey: null, status: "unavailable", unavailableReason: "not_published" });
      return;
    }
    if (res.status === 200) {
      const body = (await res.json()) as KioskSurvey;
      await this.deps.store.setSurvey({ etag: res.headers.get("etag") ?? "", body });
      this.update({ survey: body, status: "ready", unavailableReason: null });
      return;
    }
    // Server trouble: keep what we have.
    if (!cached) this.update({ status: "unavailable", unavailableReason: "offline" });
  }

  // Saves one respondent's answers durably, then tries to send them.
  async submit(surveyVersionId: string, answers: { questionId: string; value: AnswerValue }[]): Promise<void> {
    const now = this.now();
    await this.deps.store.enqueue({
      idempotencyKey: this.deps.uuid(),
      surveyVersionId,
      occurredAt: new Date(now).toISOString(),
      answers,
      queuedAt: now,
    });
    this.update({ pending: await this.deps.store.count() });
    void this.flush().then(() => this.heartbeat());
  }

  // Single-flight: a call during a flush joins it and asks for one more pass
  // (it may have queued something after the running pass looked). The returned
  // promise settles only after every requested pass has run.
  flush(): Promise<void> {
    if (this.flushing) {
      this.flushAgain = true;
      return this.flushing;
    }
    this.flushing = (async () => {
      try {
        do {
          this.flushAgain = false;
          await this.runFlush();
        } while (this.flushAgain);
      } finally {
        this.flushing = null;
      }
    })();
    return this.flushing;
  }

  private async runFlush(): Promise<void> {
    const { store } = this.deps;
    const device = this.state.device;
    if (!device) return;
    this.update({ syncing: true });
    try {
      for (;;) {
        const batch = await store.peek(BATCH_SIZE);
        if (batch.length === 0) break;
        let res: Response;
        try {
          res = await this.call(
            "responses/batch",
            {
              method: "POST",
              body: {
                responses: batch.map((r) => ({
                  idempotencyKey: r.idempotencyKey,
                  surveyVersionId: r.surveyVersionId,
                  occurredAt: r.occurredAt,
                  answers: r.answers,
                })),
              },
            },
            device.token,
          );
        } catch {
          return this.syncFailed();
        }
        if (res.status === 401) return this.markUnpaired();
        if (!res.ok) return this.syncFailed();
        const { results } = (await res.json()) as { results: BatchItemResult[] };
        const settled = results.flatMap((r) => {
          const key = batch[r.index]?.idempotencyKey;
          return key ? [key] : [];
        });
        await store.remove(settled);
        this.failures = 0;
        this.cancelRetry();
        this.update({
          lastSyncAt: this.now(),
          lastSyncFailed: false,
          rejected: this.state.rejected + results.filter((r) => r.result === "rejected").length,
        });
        // A reply that settles nothing would loop forever; treat it as a failure.
        if (settled.length === 0) return this.syncFailed();
      }
    } finally {
      this.update({ syncing: false, pending: await store.count() });
    }
  }

  private syncFailed(): void {
    this.failures += 1;
    this.update({ lastSyncFailed: true });
    this.cancelRetry();
    this.retryHandle = this.setTimer(() => {
      this.retryHandle = null;
      void this.flush();
    }, retryDelay(this.failures, this.random));
  }

  private cancelRetry(): void {
    if (this.retryHandle !== null) this.clearTimer(this.retryHandle);
    this.retryHandle = null;
  }

  private async markUnpaired(): Promise<void> {
    this.cancelRetry();
    await this.unpair();
  }

  // Last seen, queue size and app version for the dashboard. Throttled (a cost
  // driver: submits would otherwise send one per respondent), except when the
  // queue size changed since the last report, so the dashboard is not left stale.
  async heartbeat(force = false): Promise<void> {
    const device = this.state.device;
    if (!device || this.heartbeatInFlight) return;
    this.heartbeatInFlight = true;
    try {
      await this.sendHeartbeat(device, force);
    } finally {
      this.heartbeatInFlight = false;
    }
  }

  private async sendHeartbeat(device: PairedDevice, force: boolean): Promise<void> {
    const now = this.now();
    const queueDepth = await this.deps.store.count();
    if (!force && queueDepth === this.lastReportedDepth && now - this.lastHeartbeatAt < HEARTBEAT_MIN_GAP_MS) return;
    this.lastHeartbeatAt = now;
    try {
      const res = await this.call(
        "heartbeat",
        { method: "POST", body: { queueDepth, appVersion: KIOSK_APP_VERSION } },
        device.token,
      );
      if (res.status === 401) await this.markUnpaired();
      else if (res.ok) this.lastReportedDepth = queueDepth;
    } catch {
      // Offline: the next heartbeat will report.
    }
  }
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    return body.error?.message ?? fallback;
  } catch {
    return fallback;
  }
}
