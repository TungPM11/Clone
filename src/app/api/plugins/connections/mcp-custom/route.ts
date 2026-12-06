import { randomUUID } from "node:crypto";
import { listConnections } from "@/server/db/queries/plugins-store";
import { HttpError } from "@/server/http/errors";
import {
  assertSameOrigin,
  parseJsonBody,
  requireUserId,
} from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import {
  CUSTOM_MCP_ID,
  customMcpBodySchema,
  MAX_CUSTOM_MCP_CONNECTIONS,
  saveConnection,
  toPublicConnection,
} from "@/server/plugins/connections";
import { assertWithinPluginWriteLimit } from "@/server/plugins/rate-limit";
import { encryptSecret } from "@/server/plugins/secrets";

/**
 * Adds a custom MCP server (https only, no private hosts). The URL is only
 * stored: nothing on the server connects to it in this release.
 */
export const POST = handleRoute(
  "Create custom MCP connection error",
  "Failed to add the MCP server",
  async (request: Request) => {
    assertSameOrigin(request);
    const userId = await requireUserId();
    assertWithinPluginWriteLimit(userId);
    const body = await parseJsonBody(request, customMcpBodySchema);

    const existing = await listConnections(userId);
    const customCount = existing.filter(
      (c) => c.kind === "mcp" && CUSTOM_MCP_ID.test(c.catalogId),
    ).length;
    if (customCount >= MAX_CUSTOM_MCP_CONNECTIONS) {
      throw new HttpError(
        409,
        `You can add at most ${MAX_CUSTOM_MCP_CONNECTIONS} custom MCP servers`,
      );
    }

    const config: Record<string, string> = { url: body.url };
    if (body.headerName !== undefined) {
      config.headerName = body.headerName;
    }
    const row = await saveConnection(userId, {
      kind: "mcp",
      catalogId: `custom-${randomUUID()}`,
      name: body.name,
      config,
      secretEncrypted:
        body.secret === undefined ? null : encryptSecret(body.secret),
    });
    return Response.json({ connection: toPublicConnection(row) });
  },
);
