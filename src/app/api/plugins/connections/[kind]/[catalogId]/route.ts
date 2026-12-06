import {
  type ConnectionInput,
  deleteConnection,
  getConnection,
} from "@/server/db/queries/plugins-store";
import { badRequestError, HttpError } from "@/server/http/errors";
import {
  assertSameOrigin,
  parseJsonBody,
  requireUserId,
} from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { getCatalogEntry } from "@/server/plugins/catalog";
import {
  CUSTOM_MCP_ID,
  parseCatalogId,
  parseGenericKind,
  putConnectionBodySchema,
  saveConnection,
  toPublicConnection,
} from "@/server/plugins/connections";
import { assertWithinPluginWriteLimit } from "@/server/plugins/rate-limit";
import { encryptSecret } from "@/server/plugins/secrets";

type Context = RouteContext<"/api/plugins/connections/[kind]/[catalogId]">;

async function authorizeWrite(request: Request, params: Context["params"]) {
  assertSameOrigin(request);
  const userId = await requireUserId();
  assertWithinPluginWriteLimit(userId);
  const raw = await params;
  const kind = parseGenericKind(raw.kind);
  const catalogId = parseCatalogId(raw.catalogId);
  return { userId, kind, catalogId };
}

const notFound = () => new HttpError(404, "Connection not found");

/**
 * Saves the secret (and optional baseUrl) for a catalog entry, or replaces
 * the secret of one of the caller's own custom MCP connections.
 */
export const PUT = handleRoute(
  "Save plugin connection error",
  "Failed to save the connection",
  async (request: Request, { params }: Context) => {
    const { userId, kind, catalogId } = await authorizeWrite(request, params);
    const body = await parseJsonBody(request, putConnectionBodySchema);

    let input: ConnectionInput;
    if (kind === "mcp" && CUSTOM_MCP_ID.test(catalogId)) {
      const existing = await getConnection(userId, kind, catalogId);
      if (!existing) {
        throw notFound();
      }
      if (body.config !== undefined) {
        throw badRequestError("A custom MCP connection only takes a secret");
      }
      input = {
        kind,
        catalogId,
        name: existing.name,
        config: existing.config,
        secretEncrypted: encryptSecret(body.secret),
      };
    } else {
      const entry = getCatalogEntry(kind, catalogId);
      if (!entry) {
        throw notFound();
      }
      const baseUrl = body.config?.baseUrl;
      input = {
        kind,
        catalogId,
        name: entry.name,
        config: baseUrl ? { baseUrl } : {},
        secretEncrypted: encryptSecret(body.secret),
      };
    }

    const row = await saveConnection(userId, input);
    return Response.json({ connection: toPublicConnection(row) });
  },
);

/** Removes the caller's connection; succeeds when there is none. */
export const DELETE = handleRoute(
  "Delete plugin connection error",
  "Failed to delete the connection",
  async (request: Request, { params }: Context) => {
    const { userId, kind, catalogId } = await authorizeWrite(request, params);
    await deleteConnection(userId, kind, catalogId);
    return Response.json({ ok: true });
  },
);
