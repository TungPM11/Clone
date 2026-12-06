import "server-only";

import { HttpError } from "./errors";

/** Feature switched off in HPT: every disabled route answers 501. */
export function notAvailable(): never {
  throw new HttpError(501, "Not available in HPT yet");
}
