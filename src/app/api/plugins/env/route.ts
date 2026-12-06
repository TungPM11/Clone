import { listEnvVars } from "@/server/db/queries/plugins-store";
import { requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { toPublicEnvVar } from "@/server/plugins/env-vars";

/** The caller's variables: names and scopes only, never a value. */
export const GET = handleRoute(
  "List environment variables error",
  "Failed to load environment variables",
  async (_request: Request) => {
    const userId = await requireUserId();
    const rows = await listEnvVars(userId);
    return Response.json({ variables: rows.map(toPublicEnvVar) });
  },
);
