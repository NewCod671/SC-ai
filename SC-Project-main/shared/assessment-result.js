export function assessmentResult(runs, assessment, allowHistory = false) {
  const completed = runs.filter(run => {
    if ((run.processing_mode || "standard") !== (assessment.processing_mode || "standard")) return false;
    const status = run.status ?? (run.processing_mode === "codex" ? null : run.completion_status ?? "completed");
    return ["completed", "completed_with_warnings"].includes(status);
  });
  return completed.findLast(run => run.stale === false && run.revision === assessment.current_version)
    ?? (allowHistory ? completed.at(-1) : null) ?? null;
}
