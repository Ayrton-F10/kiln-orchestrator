/** The log filename for a run: path-invalid characters become dashes. */
export const runLogFilename = (runId: string): string =>
  `${runId.replaceAll(/[/\\:*?"<>|]/gu, "-")}.log`;
