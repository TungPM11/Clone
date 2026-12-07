import { listConnectionRowsForStatus } from "@/server/db/queries/plugins-store";
import { requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { toPublicConnection } from "@/server/plugins/connections";

/** The caller's connections, with a status but never a secret. */
export const GET = handleRoute(
  "List plugin connections error",
  "Failed to load connections",
  async (_request: Request) => {
    const userId = await requireUserId();
    const rows = await listConnectionRowsForStatus(userId);
    return Response.json(
      { connections: rows.map(toPublicConnection) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  },
);
