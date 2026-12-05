import { z } from "zod";

export const MAX_QUESTIONS = 30;
export const MAX_OPTIONS = 12;
export const DEFAULT_TEXT_MAX_LENGTH = 280;

export const surveyNameSchema = z.string().trim().min(1, "Name is required").max(120, "Name is too long");
const questionText = z.string().trim().min(1, "Question text is required").max(200, "Question text is too long");

const scored = z.object({
  type: z.enum(["SMILEY", "RATING", "NPS"]),
  text: questionText,
  required: z.boolean().default(true),
});

const choice = z.object({
  type: z.enum(["SINGLE_CHOICE", "MULTIPLE_CHOICE"]),
  text: questionText,
  required: z.boolean().default(true),
  options: z
    .array(z.string().trim().min(1, "Option text is required").max(80, "Option text is too long"))
    .min(2, "Add at least two options")
    .max(MAX_OPTIONS, `At most ${MAX_OPTIONS} options`)
    .refine((labels) => new Set(labels.map((l) => l.toLowerCase())).size === labels.length, "Options must be different"),
});

// Short text is always optional (BR-03).
const text = z.object({
  type: z.literal("TEXT"),
  text: questionText,
  maxLength: z.int().min(1).max(500).default(DEFAULT_TEXT_MAX_LENGTH),
});

export const questionInputSchema = z.discriminatedUnion("type", [scored, choice, text]);
export type QuestionInput = z.infer<typeof questionInputSchema>;

export const surveyIdSchema = z.object({ surveyId: z.uuid() });
export const createSurveySchema = z.object({ name: surveyNameSchema });
export const renameSurveySchema = z.object({ surveyId: z.uuid(), name: surveyNameSchema });
export const saveDraftSchema = z.object({
  surveyId: z.uuid(),
  questions: z.array(questionInputSchema).max(MAX_QUESTIONS, `At most ${MAX_QUESTIONS} questions`),
});
