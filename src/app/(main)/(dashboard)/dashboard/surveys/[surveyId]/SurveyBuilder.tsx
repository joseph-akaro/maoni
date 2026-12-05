"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import type { ActionState } from "../../_lib/action";
import { archiveSurveyAction, publishSurveyAction, saveDraftAction } from "../actions";

type QuestionType = "SMILEY" | "RATING" | "NPS" | "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "TEXT";

export type BuilderQuestion = {
  type: QuestionType;
  text: string;
  required: boolean;
  options: string[];
  maxLength: number;
};

type Row = BuilderQuestion & { key: string };

const TYPES: { type: QuestionType; label: string; hint: string }[] = [
  { type: "SMILEY", label: "Smiley", hint: "Five faces, from very unhappy to very happy" },
  { type: "RATING", label: "Star rating", hint: "1 to 5 stars" },
  { type: "NPS", label: "NPS", hint: "0 to 10: how likely to recommend" },
  { type: "SINGLE_CHOICE", label: "Single choice", hint: "Pick one option" },
  { type: "MULTIPLE_CHOICE", label: "Multiple choice", hint: "Pick any options" },
  { type: "TEXT", label: "Short text", hint: "Optional comment, personal details masked" },
];

const DEFAULT_TEXT: Record<QuestionType, string> = {
  SMILEY: "How was your visit today?",
  RATING: "How would you rate our service?",
  NPS: "How likely are you to recommend us to a friend or family member?",
  SINGLE_CHOICE: "Which service did you use?",
  MULTIPLE_CHOICE: "What went well?",
  TEXT: "Anything else you'd like to tell us?",
};

const isChoice = (type: QuestionType) => type === "SINGLE_CHOICE" || type === "MULTIPLE_CHOICE";

function toPayload(rows: Row[]) {
  return rows.map(({ type, text, required, options, maxLength }) =>
    type === "TEXT"
      ? { type, text, maxLength }
      : isChoice(type)
        ? { type, text, required, options }
        : { type, text, required },
  );
}

let counter = 0;
const newKey = () => `q${Date.now()}-${counter++}`;

type Props = {
  surveyId: string;
  initialQuestions: BuilderQuestion[];
  editable: boolean;
  hasUnpublishedDraft: boolean;
  freeTextEnabled: boolean;
};

export function SurveyBuilder({ surveyId, initialQuestions, editable, hasUnpublishedDraft, freeTextEnabled }: Props) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(() => initialQuestions.map((q) => ({ ...q, key: newKey() })));
  const [saved, setSaved] = useState(() => JSON.stringify(toPayload(rows)));
  const [status, setStatus] = useState<ActionState>({ status: "idle" });
  const [pending, startTransition] = useTransition();
  const dirty = useMemo(() => JSON.stringify(toPayload(rows)) !== saved, [rows, saved]);

  const update = (key: string, patch: Partial<BuilderQuestion>) =>
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (index: number, by: -1 | 1) =>
    setRows((current) => {
      const next = [...current];
      const [row] = next.splice(index, 1);
      if (row) next.splice(index + by, 0, row);
      return next;
    });
  const add = (type: QuestionType) =>
    setRows((current) => [
      ...current,
      {
        key: newKey(),
        type,
        text: DEFAULT_TEXT[type],
        required: type !== "TEXT",
        options: isChoice(type) ? ["Option 1", "Option 2"] : [],
        maxLength: 280,
      },
    ]);

  const save = () =>
    startTransition(async () => {
      const payload = toPayload(rows);
      const result = await saveDraftAction(surveyId, payload);
      setStatus(result);
      if (result.status === "ok") {
        setSaved(JSON.stringify(payload));
        router.refresh();
      }
    });

  const publish = () =>
    startTransition(async () => {
      if (dirty) {
        const payload = toPayload(rows);
        const saveResult = await saveDraftAction(surveyId, payload);
        if (saveResult.status !== "ok") return setStatus(saveResult);
        setSaved(JSON.stringify(payload));
      }
      setStatus(await publishSurveyAction(surveyId));
      router.refresh();
    });

  const archive = () => {
    if (!window.confirm("Archive this survey? Devices will stop showing it.")) return;
    startTransition(async () => {
      setStatus(await archiveSurveyAction(surveyId));
      router.refresh();
    });
  };

  return (
    <>
      <div className="card">
        <h2>Questions</h2>
        {rows.length === 0 && <p className="muted">No questions yet. Add one below.</p>}
        <ol className="questions">
          {rows.map((row, index) => (
            <li key={row.key} className="question">
              <div className="question-head">
                <span className="badge">{TYPES.find((t) => t.type === row.type)?.label}</span>
                {editable && (
                  <span className="question-tools">
                    <button type="button" className="link" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Move up">
                      ↑
                    </button>
                    <button
                      type="button"
                      className="link"
                      onClick={() => move(index, 1)}
                      disabled={index === rows.length - 1}
                      aria-label="Move down"
                    >
                      ↓
                    </button>
                    <button type="button" className="link danger-text" onClick={() => setRows((c) => c.filter((r) => r.key !== row.key))}>
                      Remove
                    </button>
                  </span>
                )}
              </div>
              {editable ? (
                <input
                  className="input wide"
                  value={row.text}
                  maxLength={200}
                  onChange={(e) => update(row.key, { text: e.target.value })}
                  aria-label={`Question ${index + 1} text`}
                />
              ) : (
                <p>{row.text}</p>
              )}
              {isChoice(row.type) && (
                <ul className="options">
                  {row.options.map((option, i) => (
                    <li key={i}>
                      {editable ? (
                        <>
                          <input
                            className="input"
                            value={option}
                            maxLength={80}
                            aria-label={`Option ${i + 1}`}
                            onChange={(e) =>
                              update(row.key, { options: row.options.map((o, j) => (j === i ? e.target.value : o)) })
                            }
                          />
                          <button
                            type="button"
                            className="link danger-text"
                            disabled={row.options.length <= 2}
                            onClick={() => update(row.key, { options: row.options.filter((_, j) => j !== i) })}
                          >
                            Remove
                          </button>
                        </>
                      ) : (
                        option
                      )}
                    </li>
                  ))}
                  {editable && row.options.length < 12 && (
                    <li>
                      <button
                        type="button"
                        className="link"
                        onClick={() => update(row.key, { options: [...row.options, `Option ${row.options.length + 1}`] })}
                      >
                        + Add option
                      </button>
                    </li>
                  )}
                </ul>
              )}
              {row.type === "TEXT" ? (
                <p className="muted small">Always optional. Up to {row.maxLength} characters.</p>
              ) : (
                <label className="check small">
                  <input
                    type="checkbox"
                    checked={row.required}
                    disabled={!editable}
                    onChange={(e) => update(row.key, { required: e.target.checked })}
                  />
                  Answer required
                </label>
              )}
            </li>
          ))}
        </ol>

        {editable && (
          <div className="add-question">
            <span className="muted small">Add a question:</span>
            {TYPES.filter((t) => t.type !== "TEXT" || freeTextEnabled).map((t) => (
              <button key={t.type} type="button" className="button secondary" title={t.hint} onClick={() => add(t.type)}>
                {t.label}
              </button>
            ))}
            {!freeTextEnabled && <span className="muted small">Short text is off (Settings).</span>}
          </div>
        )}
      </div>

      {editable && (
        <div className="card toolbar">
          <button type="button" className="button secondary" onClick={save} disabled={pending || !dirty}>
            Save draft
          </button>
          <button
            type="button"
            className="button primary"
            onClick={publish}
            disabled={pending || rows.length === 0 || (!dirty && !hasUnpublishedDraft)}
          >
            Publish
          </button>
          <button type="button" className="button danger" onClick={archive} disabled={pending}>
            Archive
          </button>
          {dirty && <span className="muted small">Unsaved changes</span>}
          {status.status !== "idle" && (
            <span role="status" className={status.status === "error" ? "error" : "ok"}>
              {status.message}
            </span>
          )}
        </div>
      )}
    </>
  );
}
