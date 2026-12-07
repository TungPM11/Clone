import { deleteConnection } from "@/server/db/queries/plugins-store";
import { badRequestError, HttpError } from "@/server/http/errors";
import {
  assertSameOrigin,
  parseJsonBody,
  requireUserId,
} from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { getCatalogEntry } from "@/server/plugins/catalog";
import {
  connectorTokenBodySchema,
  saveConnection,
  toPublicConnection,
} from "@/server/plugins/connections";
import {
  type ConnectorProvider,
  isConnectorProvider,
  validateConnectorToken,
} from "@/server/plugins/connectors";
import { assertWithinPluginWriteLimit } from "@/server/plugins/rate-limit";
import { encryptSecret } from "@/server/plugins/secrets";

type Context = RouteContext<"/api/plugins/connectors/[provider]">;

async function authorizeWrite(
  request: Request,
  params: Context["params"],
): Promise<{ userId: string; provider: ConnectorProvider }> {
  assertSameOrigin(request);
  const userId = await requireUserId();
  assertWithinPluginWriteLimit(userId);
  const { provider } = await params;
  if (!isConnectorProvider(provider)) {
    throw badRequestError("Unknown connector");
  }
  return { userId, provider };
}

/**
 * Links a GitHub or Figma account: the token is checked against the
 * provider's API first and stored (encrypted) only when it is accepted.
 */
export const PUT = handleRoute(
  "Save connector error",
  "Failed to link the account",
  async (request: Request, { params }: Context) => {
    const { userId, provider } = await authorizeWrite(request, params);
    const { token } = await parseJsonBody(request, connectorTokenBodySchema);
    const entry = getCatalogEntry("connector", provider);
    if (!entry) {
      throw new HttpError(404, "Connector not found");
    }

    // Throws ConnectorRejectedError (400) or ConnectorUnavailableError (502).
    const { login } = await validateConnectorToken(provider, token);

    const row = await saveConnection(userId, {
      kind: "connector",
      catalogId: provider,
      name: entry.name,
      config: { login },
      secretEncrypted: encryptSecret(token),
    });
    return Response.json({ connection: toPublicConnection(row) });
  },
);

/** Unlinks the account; succeeds when it is not linked. */
export const DELETE = handleRoute(
  "Delete connector error",
  "Failed to unlink the account",
  async (request: Request, { params }: Context) => {
    const { userId, provider } = await authorizeWrite(request, params);
    await deleteConnection(userId, "connector", provider);
    return Response.json({ ok: true });
  },
);
