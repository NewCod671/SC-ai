import test from "node:test";
import assert from "node:assert/strict";
import { buildManloadRows } from "../server/llm/manload-estimator.js";
import { validateActivityReview } from "../server/llm/manload-scope.js";
import { summarizeManload } from "../server/llm/manload-summary.js";

test("only known activities with verified quotes and a single adjustment are accepted", () => {
  const activities = [{code:"A1"}, {code:"A2"}, {code:"A3"}];
  const quote = "Add a tagging column to the findings register.";
  const extraWork = "Perform a separate payroll supplier audit.";
  const make = (code, impact = "small-increase", evidenceQuote = quote) => ({
    code, impact, evidenceQuote, reason:"Added work in the Scope of Work"
  });
  const result = validateActivityReview({
    activityAdjustments:[
      make("a1"), make("A2"), make("A2", "small-decrease"),
      make("unknown"), make("A3", "small-increase", "A quote not found in the scope")
    ],
    reviewItems:[{evidenceQuote:extraWork, reason:"The reference does not include supplier audits"}]
  }, activities, quote + "\n" + extraWork);

  assert.deepEqual(Object.keys(result.adjustments), ["A1"]);
  assert.equal(result.adjustments.A1.factor, 1.15);
  assert.equal(result.rejected, 4);
  assert.equal(result.reviewItems[0].quote, extraWork);
});

test("activity adjustments preserve unchanged work and round the merged activity total once", () => {
  const task = code => ({
    code, description:"Reference activity",
    allocations:{ reference:{ onsiteDays:0.5, offsiteDays:0.5 } }
  });
  const sheet = {sections:[{name:"Phase 1", durationDays:10, tasks:[task("A1"), task("A2")]}]};
  const template = {
    team:[{name:"reference", role:"Consultant", slot:0}],
    sheets:{onsite:sheet, offsite:sheet}
  };
  const team = [{id:1, position:0, role_title:"Consultant", display_name:"Example Member"}];
  const activityReview = {adjustments:{A1:{factor:1.35, quote:"Run an extra analysis step.", reason:"Additional analysis"}}};
  const reference = buildManloadRows({template, team, activityAdjustments:{}});
  const estimate = buildManloadRows({template, team, activityAdjustments:activityReview.adjustments});
  const summary = summarizeManload({
    estimate, reference, team, activityReview, scope:{}, teamReasons:new Map(), availableProfiles:1
  });

  assert.equal(reference.totalManDays, 2);
  assert.equal(estimate.totalManDays, 2.5);
  assert.equal(estimate.totalDurationDays, 10);
  assert.deepEqual(estimate.rows[1], reference.rows[1]);
  assert.equal(summary.activities[0].plannedDays, 1.5);
  assert.equal(summary.team[0].manDays, 2.5);
});

test("a model suggesting a capped increase for several extra full exercises cannot change effort", () => {
  const quote = "Run two additional full business continuity tabletop exercises beyond the standard exercise.";
  const result = validateActivityReview({
    activityAdjustments:[{code:"B2", impact:"large-increase", evidenceQuote:quote, reason:"Extra full exercises"}],
    reviewItems:[]
  }, [{code:"B2"}], quote);
  assert.deepEqual(result.adjustments, {});
  assert.equal(result.reviewItems[0].quote, quote);
  assert.match(result.reviewItems[0].reason, /effort per run/);
});
