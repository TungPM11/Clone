import { badRequestError } from "@/server/http/errors";
import { requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";
import { isCatalogKind, listCatalog } from "@/server/plugins/catalog";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const DIGITS = /^\d{1,9}$/;

function intParam(
  params: URLSearchParams,
  name: string,
  fallback: number,
): number {
  const values = params.getAll(name);
  if (values.length === 0) {
    return fallback;
  }
  const [raw] = values;
  if (values.length > 1 || raw === undefined || !DIGITS.test(raw)) {
    throw badRequestError(`Invalid ${name}`);
  }
  return Number(raw);
}

/** A page of the captured plugin catalog for one kind. */
export const GET = handleRoute(
  "Plugin catalog error",
  "Failed to load the plugin catalog",
  async (request: Request) => {
    await requireUserId();
    const params = new URL(request.url).searchParams;

    const kinds = params.getAll("kind");
    const kind = kinds.length === 1 ? kinds[0] : undefined;
    if (!isCatalogKind(kind)) {
      throw badRequestError("Invalid kind");
    }
    const offset = intParam(params, "offset", 0);
    const limit = intParam(params, "limit", DEFAULT_LIMIT);
    if (limit < 1 || limit > MAX_LIMIT) {
      throw badRequestError(`limit must be between 1 and ${MAX_LIMIT}`);
    }

    return Response.json(listCatalog(kind, { offset, limit }));
  },
);
