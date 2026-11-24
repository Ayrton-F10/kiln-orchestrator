/** Convert subprocess diagnostics to messages that are safe to display. */
export const reviewCheckFailure = (output: string): string => {
  if (/\bENOENT\b|PR-Agent was not found/iu.test(output)) {
    return "PR-Agent was not found. Install it with uv tool install --python 3.13 pr-agent.";
  }
  if (
    /authenticationerror|no valid api key|unauthorized|provider rejected|\b401\b/iu.test(
      output,
    )
  ) {
    return "The model provider rejected the configured credential. Check the key and endpoint in .sandcastle/.env.";
  }
  if (
    /no api key|key is the placeholder|set a real key|could not find a model provider credential/iu.test(
      output,
    )
  ) {
    return "PR-Agent could not find a model provider credential. Check .sandcastle/.env.";
  }
  if (/ratelimit|rate limit|rate-limited|\b429\b/iu.test(output)) {
    return "The model provider rate-limited the PR-Agent check. Try again in a moment.";
  }
  return "PR-Agent could not complete its model check. Check the reviewer model and endpoint settings.";
};
