import "server-only";

import { HttpError } from "@/server/http/errors";

// Validates a connector token against the provider's own API. Only these two
// fixed URLs are ever requested; no user-supplied URL is fetched. Messages
// never contain the token or anything the upstream service sent back.

export type ConnectorProvider = "github" | "figma";

export const CONNECTOR_PROVIDERS: readonly ConnectorProvider[] = [
  "github",
  "figma",
];

export const CONNECTOR_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_LOGIN_LENGTH = 80;

interface ProviderSpec {
  label: string;
  url: string;
  headers: (token: string) => Record<string, string>;
  login: (body: Record<string, unknown>) => unknown[];
}

const PROVIDERS: Record<ConnectorProvider, ProviderSpec> = {
  github: {
    label: "GitHub",
    url: "https://api.github.com/user",
    headers: (token) => ({
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "hpt",
    }),
    login: (body) => [body.login],
  },
  figma: {
    label: "Figma",
    url: "https://api.figma.com/v1/me",
    headers: (token) => ({ "X-Figma-Token": token }),
    // Figma user ids are strings today; accept a numeric id defensively.
    login: (body) => [
      body.handle,
      typeof body.id === "number" ? String(body.id) : body.id,
    ],
  },
};

export function isConnectorProvider(
  value: unknown,
): value is ConnectorProvider {
  return (
    typeof value === "string" &&
    (CONNECTOR_PROVIDERS as readonly string[]).includes(value)
  );
}

/** The service answered 401/403: the token is not valid. */
export class ConnectorRejectedError extends HttpError {
  constructor(provider: ConnectorProvider) {
    super(400, `${PROVIDERS[provider].label} rejected that token`);
    this.name = "ConnectorRejectedError";
  }
}

/** Network error, timeout, redirect, unexpected status or response. */
export class ConnectorUnavailableError extends HttpError {
  constructor(provider: ConnectorProvider, timedOut = false) {
    const label = PROVIDERS[provider].label;
    super(
      502,
      timedOut
        ? `Could not reach ${label} (timed out after ${CONNECTOR_TIMEOUT_MS / 1000} s)`
        : `Could not reach ${label}`,
    );
    this.name = "ConnectorUnavailableError";
  }
}

let fetchOverride: typeof fetch | null = null;

/** Test hook: replaces the fetch used by validateConnectorToken (null resets). */
export function setFetchForTests(fn: typeof fetch | null): void {
  fetchOverride = fn;
}

/** Strips control and format characters, trims, and caps at 80 characters. */
export function sanitizeLogin(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim()
    .slice(0, MAX_LOGIN_LENGTH)
    .trim();
}

class BodyTooLargeError extends Error {}

// Cancelling a body we no longer need is best effort.
const ignoreError = () => undefined;

async function readCapped(response: Response): Promise<string> {
  if (!response.body) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(ignoreError);
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function pickLogin(spec: ProviderSpec, text: string): string | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  for (const candidate of spec.login(body as Record<string, unknown>)) {
    if (typeof candidate === "string") {
      const login = sanitizeLogin(candidate);
      if (login) {
        return login;
      }
    }
  }
  return null;
}

export async function validateConnectorToken(
  provider: ConnectorProvider,
  token: string,
  fetchImpl: typeof fetch = fetchOverride ?? fetch,
): Promise<{ login: string }> {
  const spec = PROVIDERS[provider];
  const signal = AbortSignal.timeout(CONNECTOR_TIMEOUT_MS);
  const unavailable = () =>
    new ConnectorUnavailableError(
      provider,
      signal.aborted &&
        (signal.reason as { name?: unknown } | undefined)?.name ===
          "TimeoutError",
    );

  let text: string;
  try {
    const response = await fetchImpl(spec.url, {
      method: "GET",
      headers: spec.headers(token),
      redirect: "error",
      signal,
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(ignoreError);
      throw new ConnectorRejectedError(provider);
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(ignoreError);
      throw unavailable();
    }
    text = await readCapped(response);
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    // Deliberately drop the cause: it may echo request details.
    throw unavailable();
  }

  const login = pickLogin(spec, text);
  if (!login) {
    throw unavailable();
  }
  return { login };
}
