import {
  countEnvVars,
  deleteEnvVar,
  getEnvVarEncrypted,
  listEnvVars,
  upsertEnvVar,
} from "@/server/db/queries/plugins-store";
import { HttpError } from "@/server/http/errors";
import {
  assertSameOrigin,
  parseJsonBody,
  requireUserId,
} from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import {
  MAX_ENV_VARS,
  putEnvBodySchema,
  toPublicEnvVar,
  validateEnvName,
} from "@/server/plugins/env-vars";
import { assertWithinPluginWriteLimit } from "@/server/plugins/rate-limit";
import { safeWrite } from "@/server/plugins/safe-write";
import { encryptSecret } from "@/server/plugins/secrets";

type Context = RouteContext<"/api/plugins/env/[name]">;

async function authorizeWrite(request: Request, params: Context["params"]) {
  assertSameOrigin(request);
  const userId = await requireUserId();
  assertWithinPluginWriteLimit(userId);
  const name = validateEnvName((await params).name);
  return { userId, name };
}

/**
 * Stores (or replaces) a variable's value, encrypted. Values are write-only:
 * no route returns them.
 */
export const PUT = handleRoute(
  "Save environment variable error",
  "Failed to save the variable",
  async (request: Request, { params }: Context) => {
    const { userId, name } = await authorizeWrite(request, params);
    const body = await parseJsonBody(request, putEnvBodySchema);

    // Soft quota: the count and the upsert are separate statements, so
    // simultaneous requests can exceed 100 by a few. The unique
    // (user, name) constraint still prevents duplicates; no extra locking.
    if ((await getEnvVarEncrypted(userId, name)) === null) {
      if ((await countEnvVars(userId)) >= MAX_ENV_VARS) {
        throw new HttpError(
          409,
          `You can store up to ${MAX_ENV_VARS} variables`,
        );
      }
    }

    const valueEncrypted = encryptSecret(body.value);
    await safeWrite(
      () => upsertEnvVar(userId, name, valueEncrypted),
      "Failed to save the environment variable",
    );
    const saved = (await listEnvVars(userId)).find((v) => v.name === name);
    if (!saved) {
      throw new Error("Failed to save the environment variable");
    }
    return Response.json({ variable: toPublicEnvVar(saved) });
  },
);

/** Removes the caller's variable; succeeds when there is none. */
export const DELETE = handleRoute(
  "Delete environment variable error",
  "Failed to delete the variable",
  async (request: Request, { params }: Context) => {
    const { userId, name } = await authorizeWrite(request, params);
    await deleteEnvVar(userId, name);
    return Response.json({ ok: true });
  },
);
