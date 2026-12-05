// Application errors and the single API error shape (CLAUDE.md section 6):
// { "error": { "code", "message", "details?" } }. No stack traces or DB details.

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "NO_ORGANIZATION"
  | "ORGANIZATION_NOT_READY"
  | "ORGANIZATION_SUSPENDED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_FAILED"
  | "CONFLICT"
  | "INVALID_SIGNATURE"
  | "INVALID_PAIRING_CODE"
  | "DEVICE_UNAUTHORIZED"
  | "SURVEY_NOT_AVAILABLE"
  | "INTERNAL";

const STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  NO_ORGANIZATION: 403,
  ORGANIZATION_NOT_READY: 409,
  ORGANIZATION_SUSPENDED: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_FAILED: 422,
  CONFLICT: 409,
  INVALID_SIGNATURE: 400,
  INVALID_PAIRING_CODE: 400,
  DEVICE_UNAUTHORIZED: 401,
  SURVEY_NOT_AVAILABLE: 404,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return STATUS[this.code];
  }
}

export type ApiErrorBody = {
  error: { code: ErrorCode; message: string; details?: unknown };
};

export function errorBody(code: ErrorCode, message: string, details?: unknown): ApiErrorBody {
  return details === undefined ? { error: { code, message } } : { error: { code, message, details } };
}
