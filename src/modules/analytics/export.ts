import "server-only";
import { AppError } from "@/lib/errors";
import type { Principal } from "@/lib/tenancy";
import { maskPii } from "@/modules/responses/pii";
import { type Cell, toCsv } from "./csv";
import * as repo from "./repository";
import { REPORTING_TIME_ZONE, resolveFilter, scopeFor, type ResultsFilter } from "./service";

// CSV export of responses (BR-11, NFR-08). The same filter as the dashboard, and
// the same scope: admins export every location, members only their assigned ones
// (BRD roles table). Held-aside responses are left out; over-quota ones are kept
// and marked. Free text is exported with likely personal details masked: revealing
// them is admin-only and audited, and an export file cannot be audited.

export const MAX_EXPORT_ROWS = 50_000;

export type ResponsesExport = { filename: string; csv: string; rows: number };

export async function exportResponses(principal: Principal, input: unknown, now: Date = new Date()): Promise<ResponsesExport> {
  const { filter } = await resolveFilter(principal, input, now);
  const responses = await repo.listResponsesForExport(
    scopeFor(principal, filter, filter.from, filter.to),
    MAX_EXPORT_ROWS + 1,
  );
  if (responses.length > MAX_EXPORT_ROWS) {
    throw new AppError(
      "VALIDATION_FAILED",
      `More than ${MAX_EXPORT_ROWS.toLocaleString("en")} responses match: choose a shorter date range or a filter`,
    );
  }
  const questions = await repo.listQuestionsForVersions(principal.organizationId, [
    ...new Set(responses.map((r) => r.surveyVersionId)),
  ]);

  const header: Cell[] = [
    "Response ID",
    "Survey",
    "Version",
    "Location",
    "Device",
    "Source",
    `Answered at (${REPORTING_TIME_ZONE})`,
    `Received at (${REPORTING_TIME_ZONE})`,
    "Over plan limit",
    ...questions.map((q) => `${q.version.survey.name} v${q.version.number}: ${q.text}`),
  ];
  const questionById = new Map(questions.map((q) => [q.id, q]));
  const rows = responses.map((r): Cell[] => {
    const answers = new Map(r.answers.map((a) => [a.questionId, a]));
    const version = questions.find((q) => q.versionId === r.surveyVersionId)?.version;
    return [
      r.id,
      version?.survey.name ?? null,
      version?.number ?? null,
      r.location.name,
      r.device?.name ?? null,
      r.source === "KIOSK" ? "Kiosk" : "Public link",
      localDateTime(r.occurredAt),
      localDateTime(r.receivedAt),
      r.overQuota ? "yes" : "no",
      ...questions.map((q) => {
        const answer = answers.get(q.id);
        return answer ? answerCell(questionById.get(q.id) ?? q, answer) : null;
      }),
    ];
  });

  return { filename: filename(filter), csv: toCsv([header, ...rows]), rows: rows.length };
}

function answerCell(
  question: repo.ExportQuestion,
  answer: { numberValue: number | null; textValue: string | null; optionIds: string[] },
): Cell {
  if (answer.numberValue !== null) return answer.numberValue;
  if (answer.textValue !== null) return maskPii(answer.textValue);
  if (answer.optionIds.length > 0) {
    const labels = new Map(question.options.map((o) => [o.id, o.label]));
    return answer.optionIds.map((id) => labels.get(id) ?? "").filter(Boolean).join("; ");
  }
  return null;
}

// "YYYY-MM-DD HH:MM:SS" in the reporting time zone; spreadsheets read it as a date.
function localDateTime(at: Date): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: REPORTING_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(at);
}

function filename(filter: ResultsFilter): string {
  return `sikia-responses-${filter.from}-to-${filter.to}.csv`;
}
