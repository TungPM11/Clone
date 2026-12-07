import { V0ResponseError } from "@v0-sdk/react";
import { API_ERROR_CODES } from "@/lib/api-error-codes";
import { ApiRequestError } from "@/lib/http-client";

export const MODEL_UNAVAILABLE_MESSAGE =
  "The local model isn't running. Start Ollama and pull the model.";

export interface ChatErrorInfo {
  message: string;
  code: string | undefined;
  status: number | undefined;
  wasRejected: boolean;
}

function readBodyField(body: unknown, field: "error" | "message" | "code") {
  if (body && typeof body === "object" && field in body) {
    const value = (body as Record<string, unknown>)[field];
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
}

/** Stream errors (an `error` event) carry the server's code on the error. */
function readErrorCode(error: Error): string | undefined {
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

/**
 * The server's own message (it already says what went wrong: not running,
 * model not pulled, or a timeout), or the generic hint when it sent none.
 */
function modelUnavailableMessage(detail: string | undefined): string {
  return detail || MODEL_UNAVAILABLE_MESSAGE;
}

export function describeChatError(error: unknown): ChatErrorInfo {
  let message: string | undefined;
  let code: string | undefined;
  let status: number | undefined;

  if (error instanceof V0ResponseError) {
    status = error.status;
    code = readBodyField(error.body, "code");
    message =
      readBodyField(error.body, "error") ??
      readBodyField(error.body, "message");
  } else if (error instanceof ApiRequestError) {
    status = error.status;
    code = error.code;
    message = error.message;
  } else if (error instanceof Error) {
    code = readErrorCode(error);
    message =
      error.name === "TypeError" && /fetch/i.test(error.message)
        ? "Couldn't reach the server. Check your connection."
        : error.message;
  }

  if (code === API_ERROR_CODES.modelUnavailable) {
    message = modelUnavailableMessage(message);
  }

  return {
    message: message || "Something went wrong. Please try again.",
    code,
    status,
    wasRejected: status !== undefined,
  };
}
