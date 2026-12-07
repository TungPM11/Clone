export const API_ERROR_CODES = {
  unauthorized: "unauthorized",
  rateLimited: "rate_limited",
  modelUnavailable: "model_unavailable",
} as const;

export type ApiErrorCode =
  (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

export interface ApiErrorBody {
  error: string;
  message?: string;
  code?: ApiErrorCode;
  details?: string;
}
