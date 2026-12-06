import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ userId: "" as string }));

vi.mock("@/server/auth/auth", () => ({
  auth: vi.fn(async () =>
    mocks.userId ? { user: { id: mocks.userId } } : null,
  ),
}));

import { GET } from "@/app/api/model/route";
import { DEFAULT_MODEL_NAME } from "../model";

afterEach(() => {
  mocks.userId = "";
  vi.unstubAllEnvs();
});

describe("GET /api/model", () => {
  it("answers 401 when signed out", async () => {
    const res = await GET();
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("unauthorized");
  });

  it("returns the default model name to a signed-in user", async () => {
    mocks.userId = "user-1";
    vi.stubEnv("MODEL_NAME", "");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ model: DEFAULT_MODEL_NAME });
  });

  it("returns the configured MODEL_NAME and nothing else", async () => {
    mocks.userId = "user-1";
    vi.stubEnv("MODEL_NAME", "llama3.2:3b");
    vi.stubEnv("MODEL_API_KEY", "secret-key");
    const res = await GET();
    const body = await res.json();
    expect(body).toEqual({ model: "llama3.2:3b" });
    expect(JSON.stringify(body)).not.toContain("secret-key");
  });
});
