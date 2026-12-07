import { listEnvVarRowsForStatus } from "@/server/db/queries/plugins-store";
import { requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { toPublicEnvVar } from "@/server/plugins/env-vars";

/**
 * The caller's variables: names, scopes and whether each value is still
 * readable, never a value. The rows carry ciphertext only until they are
 * mapped by toPublicEnvVar.
 */
export const GET = handleRoute(
  "List environment variables error",
  "Failed to load environment variables",
  async (_request: Request) => {
    const userId = await requireUserId();
    const rows = await listEnvVarRowsForStatus(userId);
    return Response.json(
      { variables: rows.map(toPublicEnvVar) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  },
);
