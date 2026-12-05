"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { BrandMark } from "@/components/BrandMark";
import type { AnswerValue, KioskQuestion, KioskSurvey } from "../_lib/types";
import { useSecretTap } from "./KioskApp";

// One respondent at a time (BR-07): one question per screen, large targets,
// automatic reset after "thank you" or when abandoned, and no way back to an
// earlier respondent's answers.

const THANKS_MS = 5_000;
const ABANDONED_MS = 60_000;
const AUTO_ADVANCE_MS = 250;

// Fixed accessible sentiment palette (CLAUDE.md section 9): never customer colours.
const FACES = [
  { value: 1, label: "Very bad", fill: "#FEE4E2", stroke: "#B42318", mouth: "M32 70 Q50 54 68 70" },
  { value: 2, label: "Bad", fill: "#FFEAD5", stroke: "#B93815", mouth: "M34 68 Q50 60 66 68" },
  { value: 3, label: "Okay", fill: "#FEF0C7", stroke: "#93370D", mouth: "M34 64 H66" },
  { value: 4, label: "Good", fill: "#E3FBCC", stroke: "#3B7C0F", mouth: "M34 60 Q50 70 66 60" },
  { value: 5, label: "Very good", fill: "#D3F8DF", stroke: "#087443", mouth: "M30 58 Q50 78 70 58" },
] as const;

type Answers = Record<string, AnswerValue>;

type Props = {
  kiosk: KioskSurvey;
  onSubmit: (versionId: string, answers: { questionId: string; value: AnswerValue }[]) => Promise<void>;
  onStaff: () => void;
};

export function SurveyRunner({ kiosk, onSubmit, onStaff }: Props) {
  const { survey, branding } = kiosk;
  const questions = survey.questions;
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [phase, setPhase] = useState<"asking" | "saving" | "thanks" | "error">("asking");
  const tap = useSecretTap(onStaff);
  const pendingAdvance = useRef<ReturnType<typeof setTimeout> | null>(null);

  function reset() {
    if (pendingAdvance.current) clearTimeout(pendingAdvance.current);
    pendingAdvance.current = null;
    setStep(0);
    setAnswers({});
    setPhase("asking");
  }

  // Thank-you screen, then back to the start for the next respondent; or, if
  // someone walked away mid-survey, clear their answers.
  const idle = phase === "asking" && step === 0 && Object.keys(answers).length === 0;
  const resetAfter = phase === "thanks" ? THANKS_MS : phase === "asking" && !idle ? ABANDONED_MS : null;
  useEffect(() => {
    if (resetAfter === null) return;
    const timer = setTimeout(() => {
      pendingAdvance.current = null;
      setStep(0);
      setAnswers({});
      setPhase("asking");
    }, resetAfter);
    return () => clearTimeout(timer);
  }, [resetAfter, step, answers]);

  async function finish(final: Answers) {
    setPhase("saving");
    try {
      await onSubmit(
        survey.versionId,
        questions.flatMap((q) => (q.id in final ? [{ questionId: q.id, value: final[q.id] as AnswerValue }] : [])),
      );
      setPhase("thanks");
    } catch {
      setPhase("error");
    }
  }

  function advance(final: Answers) {
    if (step + 1 >= questions.length) void finish(final);
    else setStep(step + 1);
  }

  function answer(question: KioskQuestion, value: AnswerValue | undefined, autoAdvance = false) {
    const next = { ...answers };
    if (value === undefined) delete next[question.id];
    else next[question.id] = value;
    setAnswers(next);
    if (!autoAdvance) return;
    // A quick double tap replaces the pending move instead of skipping a question.
    if (pendingAdvance.current) clearTimeout(pendingAdvance.current);
    pendingAdvance.current = setTimeout(() => {
      pendingAdvance.current = null;
      advance(next);
    }, AUTO_ADVANCE_MS);
  }

  const theme = {
    "--kiosk-primary": branding.primaryColor,
    "--kiosk-on-primary": branding.textOnPrimary,
  } as CSSProperties;
  const question = questions[step];

  return (
    <div className="kiosk" style={theme}>
      <header className="kiosk-header" onClick={tap}>
        <span className="kiosk-brand">
          <span className="display-name">{branding.displayName}</span>
        </span>
        {phase === "asking" && questions.length > 1 ? (
          <span className="progress" aria-label={`Question ${step + 1} of ${questions.length}`}>
            {step + 1} / {questions.length}
          </span>
        ) : null}
      </header>

      <main className="kiosk-main">
        {phase === "thanks" ? (
          <button className="kiosk-thanks" onClick={reset}>
            <h1>{branding.thankYouText}</h1>
          </button>
        ) : phase === "error" ? (
          <section className="kiosk-message">
            <h1>Could not save your answers</h1>
            <p>Please tell a member of staff.</p>
            <button className="kiosk-button primary" onClick={() => void finish(answers)}>
              Try again
            </button>
          </section>
        ) : !question ? (
          <section className="kiosk-message">
            <h1>This survey has no questions yet</h1>
          </section>
        ) : (
          <QuestionScreen
            key={question.id}
            question={question}
            value={answers[question.id]}
            busy={phase === "saving"}
            isLast={step + 1 >= questions.length}
            onAnswer={(value, auto) => answer(question, value, auto)}
            onNext={() => advance(answers)}
            onBack={step > 0 ? () => setStep(step - 1) : null}
          />
        )}
      </main>

      {branding.poweredBy === "none" ? null : (
        <footer className={`kiosk-footer ${branding.poweredBy}`}>
          Powered by
          {branding.poweredBy === "full" ? <BrandMark size={18} /> : null}
          <span className="wordmark">{branding.platform.wordmark}</span>
        </footer>
      )}
    </div>
  );
}

type QuestionProps = {
  question: KioskQuestion;
  value: AnswerValue | undefined;
  busy: boolean;
  isLast: boolean;
  onAnswer: (value: AnswerValue | undefined, autoAdvance?: boolean) => void;
  onNext: () => void;
  onBack: (() => void) | null;
};

function QuestionScreen({ question, value, busy, isLast, onAnswer, onNext, onBack }: QuestionProps) {
  const answered = value !== undefined && !(Array.isArray(value) && value.length === 0) && value !== "";
  const nextLabel = isLast ? "Send" : "Next";
  // Scores and single choices move on by themselves; the rest need a button.
  const needsButton = question.type === "MULTIPLE_CHOICE" || question.type === "TEXT" || !question.required || answered;

  return (
    <section className="question-screen">
      <h1 className="question-text">{question.text}</h1>
      <div className="answer-area">
        <AnswerInput question={question} value={value} onAnswer={onAnswer} />
      </div>
      <div className="question-actions">
        {onBack ? (
          <button className="kiosk-button ghost" onClick={onBack} disabled={busy}>
            Back
          </button>
        ) : (
          <span />
        )}
        {needsButton ? (
          <button
            className="kiosk-button primary"
            onClick={onNext}
            disabled={busy || (question.required && !answered)}
          >
            {busy ? "Sending…" : answered || question.required ? nextLabel : "Skip"}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function AnswerInput({
  question,
  value,
  onAnswer,
}: {
  question: KioskQuestion;
  value: AnswerValue | undefined;
  onAnswer: QuestionProps["onAnswer"];
}) {
  switch (question.type) {
    case "SMILEY":
      return (
        <div className="faces" role="radiogroup" aria-label={question.text}>
          {FACES.map((face) => (
            <button
              key={face.value}
              role="radio"
              aria-checked={value === face.value}
              className={`face ${value === face.value ? "selected" : ""}`}
              onClick={() => onAnswer(face.value, true)}
            >
              <svg viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="50" cy="50" r="44" fill={face.fill} stroke={face.stroke} strokeWidth="6" />
                <circle cx="36" cy="40" r="5" fill={face.stroke} />
                <circle cx="64" cy="40" r="5" fill={face.stroke} />
                <path d={face.mouth} fill="none" stroke={face.stroke} strokeWidth="6" strokeLinecap="round" />
              </svg>
              <span>{face.label}</span>
            </button>
          ))}
        </div>
      );
    case "RATING":
      return (
        <div className="scale five" role="radiogroup" aria-label={question.text}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              role="radio"
              aria-checked={value === n}
              aria-label={`${n} out of 5`}
              className={`scale-button star ${typeof value === "number" && n <= value ? "selected" : ""}`}
              onClick={() => onAnswer(n, true)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z" />
              </svg>
              <span>{n}</span>
            </button>
          ))}
        </div>
      );
    case "NPS":
      return (
        <div className="nps">
          <div className="scale eleven" role="radiogroup" aria-label={question.text}>
            {Array.from({ length: 11 }, (_, n) => (
              <button
                key={n}
                role="radio"
                aria-checked={value === n}
                className={`scale-button ${value === n ? "selected" : ""}`}
                onClick={() => onAnswer(n, true)}
              >
                {n}
              </button>
            ))}
          </div>
          <div className="nps-labels">
            <span>Not at all likely</span>
            <span>Extremely likely</span>
          </div>
        </div>
      );
    case "SINGLE_CHOICE":
    case "MULTIPLE_CHOICE": {
      const multiple = question.type === "MULTIPLE_CHOICE";
      const chosen = Array.isArray(value) ? value : [];
      return (
        <div className="choices" role={multiple ? "group" : "radiogroup"} aria-label={question.text}>
          {multiple ? <p className="hint">Choose all that apply</p> : null}
          {question.options.map((option) => {
            const selected = chosen.includes(option.id);
            return (
              <button
                key={option.id}
                role={multiple ? "checkbox" : "radio"}
                aria-checked={selected}
                className={`choice ${selected ? "selected" : ""}`}
                onClick={() => {
                  if (!multiple) return onAnswer([option.id], true);
                  const next = selected ? chosen.filter((id) => id !== option.id) : [...chosen, option.id];
                  onAnswer(next.length > 0 ? next : undefined);
                }}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      );
    }
    case "TEXT": {
      const text = typeof value === "string" ? value : "";
      const max = question.maxLength ?? 280;
      return (
        <div className="text-answer">
          <textarea
            value={text}
            maxLength={max}
            rows={4}
            aria-label={question.text}
            placeholder="Optional. Please don't include names or phone numbers."
            onChange={(e) => onAnswer(e.target.value === "" ? undefined : e.target.value)}
          />
          <span className="small">
            {text.length} / {max}
          </span>
        </div>
      );
    }
  }
}
