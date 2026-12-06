import { authorizeUserRoute } from "@/server/chats/route-auth";
import { notAvailable } from "@/server/http/not-available";
import { handleRoute } from "@/server/http/route";

// Disabled in HPT.
export const POST = handleRoute(
  "Import ZIP error",
  "Failed to import the ZIP",
  async (request: Request) => {
    await authorizeUserRoute(request);
    return notAvailable();
  },
);
