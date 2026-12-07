/**
 * Runs an async request with try/catch/finally outside React components.
 * The React Compiler cannot handle `finally` clauses, so handlers delegate
 * here: `onError` sees any rejection of `work`, and `onSettled` always runs
 * afterwards (success, handled error, or an error thrown by `onError`,
 * which still propagates to the caller).
 */
export async function runSettled(
  work: () => Promise<void>,
  onError: (error: unknown) => void,
  onSettled: () => void,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    onError(error);
  } finally {
    onSettled();
  }
}
