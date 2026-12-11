export function trackLocalAIUsage(chat) {
  let durationMs = 0;
  let calls = 0;
  let reportedCalls = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const isCount = value => Number.isSafeInteger(value) && value >= 0;

  return {
    async chat(options) {
      const started = performance.now();
      calls++;
      try {
        const result = await chat(options);
        const stats = result.usage;
        if (isCount(stats?.input_tokens) && isCount(stats?.total_output_tokens)) {
          reportedCalls++;
          inputTokens += stats.input_tokens;
          outputTokens += stats.total_output_tokens;
        }
        return result;
      } finally {
        durationMs += performance.now() - started;
      }
    },
    summary() {
      return {
        durationMs: Math.round(durationMs),
        calls,
        reportedCalls,
        inputTokens: reportedCalls ? inputTokens : null,
        outputTokens: reportedCalls ? outputTokens : null,
        totalTokens: reportedCalls ? inputTokens + outputTokens : null
      };
    }
  };
}
