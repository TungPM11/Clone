import { getModelConfig } from "@/server/hpt/model";
import { requireUserId } from "@/server/http/request";
import { handleRoute } from "@/server/http/route";

/** The configured local model's name, for the read-only model indicator. */
export const GET = handleRoute(
  "Model info error",
  "Failed to load the model name",
  async () => {
    await requireUserId();
    return Response.json({ model: getModelConfig().model });
  },
);
