import "server-only";

/**
 * Runs a database write and replaces any failure by a plain error: the
 * driver's error text includes the query parameters (the ciphertext), and
 * handleRoute logs unexpected errors.
 */
export async function safeWrite<T>(
  write: () => Promise<T>,
  message: string,
): Promise<T> {
  try {
    return await write();
  } catch {
    throw new Error(message);
  }
}
