import "server-only";

/** The response body went past the cap; nothing past it was read. */
export class BodyTooLargeError extends Error {
  constructor() {
    super("Response body is too large");
    this.name = "BodyTooLargeError";
  }
}

// Cancelling a body we no longer need is best effort.
const ignoreError = () => undefined;

/**
 * Reads a response body chunk by chunk and stops (cancelling the stream) as
 * soon as more than maxBytes arrived, so an endless or huge body is never
 * buffered whole. When a signal is given, it is checked between chunks too
 * (a real fetch also aborts the body stream itself).
 */
export async function readCappedBytes(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    if (signal?.aborted) {
      await reader.cancel().catch(ignoreError);
      signal.throwIfAborted();
    }
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(ignoreError);
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * Reads a request body of at most maxBytes. A declared Content-Length over
 * the cap is refused before a single byte is read; without one (chunked
 * upload) reading stops at the cap.
 */
export async function readCappedRequestBody(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = request.headers.get("content-length");
  if (
    declared !== null &&
    !(/^\d+$/.test(declared) && Number(declared) <= maxBytes)
  ) {
    await request.body?.cancel().catch(ignoreError);
    throw new BodyTooLargeError();
  }
  return readCappedBytes(new Response(request.body), maxBytes);
}

/** Cancels a body we are not going to read. */
export async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(ignoreError);
}
