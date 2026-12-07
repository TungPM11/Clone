import { V0ResponseError } from "@v0-sdk/react";
import { describe, expect, it } from "vitest";
import { ApiRequestError } from "@/lib/http-client";
import { describeChatError, MODEL_UNAVAILABLE_MESSAGE } from "../chat-errors";

const responseError = (status: number, body: unknown) =>
  new V0ResponseError(new Response(null, { status }), body);

describe("describeChatError", () => {
  it("shows the server's own model_unavailable message as is (it already says how to start Ollama)", () => {
    const detail =
      'The model server at http://localhost:11434/v1 is unavailable: connection refused. Start Ollama ("ollama serve") and pull the model ("ollama pull qwen2.5-coder:7b").';
    const info = describeChatError(
      responseError(503, {
        error: detail,
        message: detail,
        code: "model_unavailable",
      }),
    );
    expect(MODEL_UNAVAILABLE_MESSAGE).toBe(
      "The local model isn't running. Start Ollama and pull the model.",
    );
    expect(info.message).toBe(detail);
    expect(info.status).toBe(503);
    expect(info.wasRejected).toBe(true);
  });

  it("uses the plain message when the server sends no detail", () => {
    const info = describeChatError(
      responseError(503, { code: "model_unavailable" }),
    );
    expect(info.message).toBe(MODEL_UNAVAILABLE_MESSAGE);
  });

  it("maps model_unavailable from a JSON request error too", () => {
    const info = describeChatError(
      new ApiRequestError("", 503, "model_unavailable"),
    );
    expect(info.message).toBe(MODEL_UNAVAILABLE_MESSAGE);
  });

  it("keeps other server messages and reports no key requirement", () => {
    const info = describeChatError(
      responseError(429, { error: "Slow down", code: "rate_limited" }),
    );
    expect(info).toEqual({
      message: "Slow down",
      code: "rate_limited",
      status: 429,
      wasRejected: true,
    });
  });
});

describe("describeChatError on stream errors", () => {
  it("maps a stream error event with code model_unavailable", () => {
    const error = Object.assign(new Error("Model gone."), {
      code: "model_unavailable",
    });
    const info = describeChatError(error);
    expect(info.message).toBe("Model gone.");
    expect(info.wasRejected).toBe(false);
  });

  it("does not call a model timeout 'not running'", () => {
    const detail =
      "The model at http://localhost:11434/v1 did not start answering within 180 s. Loading a model can take minutes on slow hardware: try again.";
    const error = Object.assign(new Error(detail), {
      code: "model_unavailable",
    });
    const info = describeChatError(error);
    expect(info.message).toBe(detail);
    expect(info.message).not.toContain("isn't running");
  });
});
