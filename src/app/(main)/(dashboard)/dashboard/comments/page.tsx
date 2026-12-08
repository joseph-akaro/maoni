import { z } from "zod";
import { AppError } from "@/lib/errors";
import { listWrittenAnswers, MAX_COMMENTS, type WrittenAnswers } from "@/modules/analytics/comments";
import { listFilterDevices, localDate, REPORTING_TIME_ZONE } from "@/modules/analytics/service";
import { listLocations } from "@/modules/locations/service";
import { listSurveys } from "@/modules/surveys/service";
import { FilterForm, readFilterParams } from "../_components/FilterForm";
import { loadPrincipal } from "../_lib/principal";
import { RevealButton } from "./RevealButton";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: REPORTING_TIME_ZONE,
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export default async function CommentsPage({ searchParams }: { searchParams: SearchParams }) {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  const requested = readFilterParams(await searchParams);

  let result: WrittenAnswers;
  let problem: string | null = null;
  try {
    result = await listWrittenAnswers(principal, requested);
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof z.ZodError)) throw error;
    problem = error instanceof z.ZodError ? (error.issues[0]?.message ?? "Invalid filter") : error.message;
    result = await listWrittenAnswers(principal, {});
  }
  const [locations, surveys, devices] = await Promise.all([
    listLocations(principal),
    listSurveys(principal),
    listFilterDevices(principal),
  ]);
  const isAdmin = principal.role === "ADMIN";
  const { filter, answers } = result;

  return (
    <>
      <h1>Comments</h1>
      <p className="muted small">
        Written answers, newest first, {filter.from} to {filter.to}. Phone numbers, emails and ID-like numbers are
        hidden as •••.{" "}
        {isAdmin
          ? "You can reveal them; each reveal is recorded in the audit log."
          : "Only admins can reveal them."}
        {principal.locationScope.kind === "some" ? " Showing only the locations assigned to you." : ""}
      </p>
      <FilterForm
        path="/dashboard/comments"
        filter={filter}
        requested={requested}
        today={localDate(new Date(), REPORTING_TIME_ZONE)}
        allLocations={principal.locationScope.kind === "all"}
        surveys={surveys}
        locations={locations}
        devices={devices}
      />
      {problem ? (
        <p className="error" role="alert">
          {problem}. Showing the last 30 days instead.
        </p>
      ) : null}

      {answers.length === 0 ? (
        <div className="card">
          <p className="muted">
            No written answers in this period. Free-text questions are off unless an admin turns them on in Settings.
          </p>
        </div>
      ) : (
        <div className="card">
          <ul className="comments">
            {answers.map((a) => (
              <li key={a.id}>
                <p className="comment-text">
                  {a.text}
                  {a.masked && isAdmin ? <RevealButton answerId={a.id} /> : null}
                </p>
                <p className="muted small">
                  {timeFormat.format(a.occurredAt)} · {a.locationName} · {a.surveyName} v{a.versionNumber}: {a.question}
                </p>
              </li>
            ))}
          </ul>
          {result.more ? (
            <p className="muted small">Showing the newest {MAX_COMMENTS}. Narrow the dates or filters to see older ones.</p>
          ) : null}
        </div>
      )}
    </>
  );
}
