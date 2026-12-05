export type QuestionType = "SMILEY" | "RATING" | "NPS" | "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "TEXT";
export type SurveyStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export type SurveySummary = {
  id: string;
  name: string;
  status: SurveyStatus;
  updatedAt: Date;
  publishedVersion: number | null;
};

export type QuestionRecord = {
  id: string;
  position: number;
  type: QuestionType;
  text: string;
  required: boolean;
  maxLength: number | null;
  options: { id: string; position: number; label: string }[];
};

export type VersionRecord = {
  id: string;
  number: number;
  publishedAt: Date | null;
  questions: QuestionRecord[];
};

export type SurveyRecord = { id: string; name: string; status: SurveyStatus };

// Score scales, defined once (CLAUDE.md section 10): smileys map to the same
// five points as the 1-5 rating; NPS is 0-10.
export const SCALE: Record<"SMILEY" | "RATING" | "NPS", { min: number; max: number }> = {
  SMILEY: { min: 1, max: 5 },
  RATING: { min: 1, max: 5 },
  NPS: { min: 0, max: 10 },
};
