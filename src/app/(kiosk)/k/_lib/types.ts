// Client-side kiosk types. The API shapes come from the server modules as
// type-only imports, so the kiosk and the API cannot drift apart.
import type { KioskQuestion, KioskSurvey } from "@/modules/kiosk/service";
import type { BatchItemResult } from "@/modules/responses/service";

export type { BatchItemResult, KioskQuestion, KioskSurvey };

export const KIOSK_APP_VERSION = "0.1.0";

export type PairedDevice = { token: string; deviceId: string };

export type CachedSurvey = { etag: string; body: KioskSurvey };

export type AnswerValue = number | string | string[];

// One respondent's completed survey, waiting to be confirmed by the server.
export type QueuedResponse = {
  idempotencyKey: string;
  surveyVersionId: string;
  occurredAt: string;
  answers: { questionId: string; value: AnswerValue }[];
  queuedAt: number;
};

// Durable storage on the device. The queue survives reloads and restarts;
// an item leaves it only after the server has answered for it.
export interface KioskStore {
  getDevice(): Promise<PairedDevice | null>;
  setDevice(device: PairedDevice | null): Promise<void>;
  getSurvey(): Promise<CachedSurvey | null>;
  setSurvey(survey: CachedSurvey | null): Promise<void>;
  enqueue(response: QueuedResponse): Promise<void>;
  // Oldest first.
  peek(limit: number): Promise<QueuedResponse[]>;
  remove(idempotencyKeys: readonly string[]): Promise<void>;
  count(): Promise<number>;
}
