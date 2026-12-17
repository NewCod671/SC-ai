import test from "node:test";
import assert from "node:assert/strict";
import { assessmentResult } from "../shared/assessment-result.js";

test("ignore cancelled, partial and wrong-provider results even if newer", () => {
  const assessment = {processing_mode:"codex", current_version:3};
  const run = {processing_mode:"codex", revision:3, stale:false, status:"completed_with_warnings"};
  const others = [{...run,status:"cancelled",completion_status:"completed_with_warnings"},
    {...run,status:"running"}, {...run,processing_mode:"standard"}];
  assert.equal(assessmentResult([run,...others], assessment), run);
  assert.equal(assessmentResult(others, assessment, true), null);
});
test("legacy standard results can be shown as history but never reported when stale", () => {
  const run = {stale:true,revision:1};
  assert.equal(assessmentResult([run], {current_version:2}), null);
  assert.equal(assessmentResult([run], {current_version:2}, true), run);
  run.stale = false;
  assert.equal(assessmentResult([run], {current_version:1}), run);
});
