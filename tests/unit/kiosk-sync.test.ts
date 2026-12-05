import { describe, expect, it } from "vitest";
import { BATCH_SIZE, KioskClient, retryDelay } from "@/app/(kiosk)/k/_lib/client";
import type { CachedSurvey, KioskStore, KioskSurvey, PairedDevice, QueuedResponse } from "@/app/(kiosk)/k/_lib/types";

// Offline sync (BR-06, NFR-04, CLAUDE.md sections 8 and 12): responses taken
// offline arrive exactly once after reconnecting, the queue survives a reload,
// and nothing leaves the queue until the server has answered for it.

class MemoryStore implements KioskStore {
  device: PairedDevice | null = null;
  survey: CachedSurvey | null = null;
  queue: QueuedResponse[] = [];
  getDevice = async () => this.device;
  setDevice = async (d: PairedDevice | null) => void (this.device = d);
  getSurvey = async () => this.survey;
  setSurvey = async (s: CachedSurvey | null) => void (this.survey = s);
  enqueue = async (r: QueuedResponse) => void this.queue.push(r);
  peek = async (limit: number) => [...this.queue].sort((a, b) => a.queuedAt - b.queuedAt).slice(0, limit);
  remove = async (keys: readonly string[]) => void (this.queue = this.queue.filter((r) => !keys.includes(r.idempotencyKey)));
  count = async () => this.queue.length;
}

const SURVEY = {
  survey: { id: "s", name: "S", versionId: "v1", versionNumber: 1, questions: [] },
} as unknown as KioskSurvey;

// Mimics the API: idempotent by key, rejects answer-less items, ETag on the survey.
class FakeServer {
  online = true;
  status = 200;
  loseNextReply = false;
  revoked = false;
  stored: string[] = [];
  batches: string[][] = [];
  ifNoneMatch: (string | null)[] = [];
  heartbeats: number[] = [];

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    if (!this.online) throw new TypeError("Failed to fetch");
    if (this.revoked && !url.endsWith("/pair")) return Response.json({ error: { code: "DEVICE_UNAUTHORIZED" } }, { status: 401 });
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url.endsWith("/pair")) return Response.json({ token: "t2", deviceId: "d" }, { status: 201 });
    if (url.endsWith("/survey")) {
      const sent = new Headers(init.headers).get("if-none-match");
      this.ifNoneMatch.push(sent);
      return sent === '"e1"' ? new Response(null, { status: 304 }) : Response.json(SURVEY, { headers: { etag: '"e1"' } });
    }
    if (url.endsWith("/heartbeat")) {
      this.heartbeats.push(body.queueDepth as number);
      return Response.json({ serverTime: "now" });
    }
    if (this.status !== 200) return Response.json({ error: { code: "INTERNAL" } }, { status: this.status });
    const items = body.responses as QueuedResponse[];
    this.batches.push(items.map((r) => r.idempotencyKey));
    const results = items.map((r, index) => {
      if (r.answers.length === 0) return { index, idempotencyKey: r.idempotencyKey, result: "rejected" };
      const result = this.stored.includes(r.idempotencyKey) ? "duplicate" : "created";
      if (result === "created") this.stored.push(r.idempotencyKey);
      return { index, idempotencyKey: r.idempotencyKey, result, responseId: r.idempotencyKey };
    });
    if (this.loseNextReply) {
      this.loseNextReply = false;
      throw new TypeError("Connection reset after the server saved the batch");
    }
    return Response.json({ results });
  };
}

function setup(store = new MemoryStore(), server = new FakeServer()) {
  store.device ??= { token: "t1", deviceId: "d" };
  let clock = 1_000;
  let key = 0;
  const timers: { fn: () => void; ms: number }[] = [];
  const client = new KioskClient({
    store,
    fetch: server.fetch,
    uuid: () => `key-${++key}`,
    now: () => ++clock,
    random: () => 0.5,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    clearTimer: () => undefined,
  });
  return { client, store, server, timers };
}

const answer = [{ questionId: "q", value: 4 }];

describe("kiosk offline queue and sync", () => {
  it("responses taken offline survive a reload and arrive exactly once after reconnecting", async () => {
    const { client, store, server } = setup();
    server.online = false;
    await client.start();
    for (let i = 0; i < 3; i++) await client.submit("v1", answer);
    await client.flush();
    expect(store.queue).toHaveLength(3);
    expect(client.getState().pending).toBe(3);

    // The tablet restarts while still offline; then the connection comes back.
    const reloaded = setup(store, server);
    server.online = true;
    await reloaded.client.start();
    expect(server.stored).toEqual(["key-1", "key-2", "key-3"]);
    expect(store.queue).toHaveLength(0);
    expect(reloaded.client.getState()).toMatchObject({ pending: 0, lastSyncFailed: false });
  });

  it("a reply lost after the server saved the batch is resent and counted once", async () => {
    const { client, store, server } = setup();
    await client.start();
    server.loseNextReply = true;
    // submit() sends at once and the reply is lost; this flush joins it and resends.
    await client.submit("v1", answer);
    await client.flush();
    expect(server.batches).toEqual([["key-1"], ["key-1"]]);
    expect(server.stored).toEqual(["key-1"]);
    expect(store.queue).toHaveLength(0);
  });

  it("server errors keep the queue and retry with growing, jittered delays", async () => {
    const { client, store, server, timers } = setup();
    await client.start();
    server.status = 503;
    // Four failed attempts: the one submit() makes, the one joined by the first
    // flush, and two more. Each schedules a retry twice as far out (jitter 0.75 here).
    await client.submit("v1", answer);
    await client.flush();
    await client.flush();
    await client.flush();
    expect(store.queue).toHaveLength(1);
    expect(timers.map((t) => t.ms)).toEqual([3_750, 7_500, 15_000, 30_000]);
    expect(client.getState().lastSyncFailed).toBe(true);

    server.status = 200;
    await client.flush();
    expect(store.queue).toHaveLength(0);
  });

  it("retry delays double up to five minutes and are spread by jitter", () => {
    expect(retryDelay(1, () => 0)).toBe(2_500);
    expect(retryDelay(1, () => 0.999)).toBeCloseTo(4_997.5);
    expect(retryDelay(4, () => 0)).toBe(20_000);
    expect(retryDelay(20, () => 0.999)).toBeLessThan(300_000);
    expect(retryDelay(20, () => 0)).toBe(150_000);
  });

  it("items the server rejects as invalid leave the queue and are counted for staff", async () => {
    const { client, store, server } = setup();
    await client.start();
    await client.submit("v1", []);
    await client.submit("v1", answer);
    await client.flush();
    expect(server.stored).toEqual(["key-2"]);
    expect(store.queue).toHaveLength(0);
    expect(client.getState().rejected).toBe(1);
  });

  it("a long backlog is sent oldest first in batches of the server's limit", async () => {
    const { client, server } = setup();
    server.online = false;
    await client.start();
    for (let i = 0; i < BATCH_SIZE + 5; i++) await client.submit("v1", answer);
    server.online = true;
    await client.flush();
    expect(server.batches.map((b) => b.length)).toEqual([BATCH_SIZE, 5]);
    expect(server.batches[0]?.[0]).toBe("key-1");
    expect(server.stored).toHaveLength(BATCH_SIZE + 5);
  });

  it("flushes that overlap send each batch once", async () => {
    const { client, server } = setup();
    server.online = false;
    await client.start();
    await client.submit("v1", answer);
    server.online = true;
    await Promise.all([client.flush(), client.flush(), client.flush()]);
    expect(server.batches).toEqual([["key-1"]]);
  });

  it("a revoked device returns to pairing and keeps its queue until paired again", async () => {
    const { client, store, server } = setup();
    server.online = false;
    await client.start();
    await client.submit("v1", answer);
    server.online = true;
    server.revoked = true;
    await client.flush();
    expect(client.getState().status).toBe("unpaired");
    expect(store.device).toBeNull();
    expect(store.queue).toHaveLength(1);

    server.revoked = false;
    expect(await client.pair("ABC234")).toBeNull();
    expect(store.device).toEqual({ token: "t2", deviceId: "d" });
    expect(server.stored).toEqual(["key-1"]);
  });

  it("the survey is cached with its ETag and shown offline", async () => {
    const { client, store, server } = setup();
    await client.start();
    await client.refreshSurvey(); // within a minute of start: skipped
    await client.refreshSurvey(true);
    expect(server.ifNoneMatch).toEqual([null, '"e1"']);
    expect(store.survey?.etag).toBe('"e1"');

    server.online = false;
    const offline = setup(store, server);
    await offline.client.start();
    expect(offline.client.getState()).toMatchObject({ status: "ready", survey: SURVEY });
  });

  it("heartbeats are throttled but report a changed queue size at once", async () => {
    const { client, server } = setup();
    await client.start();
    expect(server.heartbeats).toEqual([0]);
    await client.heartbeat();
    expect(server.heartbeats).toEqual([0]); // same depth within a minute: skipped

    server.online = false;
    await client.submit("v1", answer);
    await client.flush();
    server.online = true;
    await client.heartbeat(); // depth 1 not yet reported: sent
    await client.flush();
    await client.heartbeat(); // back to 0: sent
    await client.heartbeat(); // unchanged: skipped
    expect(server.heartbeats).toEqual([0, 1, 0]);
  });
});
