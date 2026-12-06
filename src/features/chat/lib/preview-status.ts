/** Build fields of the `/preview-url` response. */
export interface PreviewBuildStatus {
  status?: string;
  version?: number;
  log?: string;
}

/**
 * The log of a failed rebuild while an earlier good build is still served
 * (the preview then shows the old version), or null. With no good build yet
 * the preview page itself shows the log.
 */
export function failedRebuildLog(
  state: PreviewBuildStatus | undefined,
): string | null {
  if (state?.status !== "failed" || !state.version) {
    return null;
  }
  return state.log ?? "";
}
