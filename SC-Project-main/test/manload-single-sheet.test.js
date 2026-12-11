import assert from "node:assert/strict";
import test from "node:test";
import { mergeManloadWorksheetAllocations } from "../shared/manload.js";
import { planningTask, planningWorksheet } from "../server/planning-data.js";

test("Manload consolidates two legacy worksheet allocations without double counting", () => {
  const result = mergeManloadWorksheetAllocations({
    onsiteSheet: {
      1: { offsiteDays: 2, onsiteDays: 1 },
      2: { offsiteDays: "", onsiteDays: "" }
    },
    offsiteSheet: {
      1: { offsiteDays: 8, onsiteDays: 9 },
      2: { offsiteDays: 3, onsiteDays: 4 }
    }
  });

  assert.deepEqual(result, {
    onsiteSheet: {
      1: { offsiteDays: 2, onsiteDays: 1 },
      2: { offsiteDays: 3, onsiteDays: 4 }
    }
  });
});

test("planning uses the single Manload sheet for every delivery mode", () => {
  for (const mode of ["Onsite", "Offsite", "Hybrid"]) {
    assert.equal(planningWorksheet(mode), "onsiteSheet");
  }

  const task = planningTask({
    phase_code: "A1",
    phase_name: "Review",
    mandays: 7,
    member_allocations: JSON.stringify({
      onsiteSheet: { 1: { onsiteDays: 2, offsiteDays: 1 } },
      offsiteSheet: { 2: { offsiteDays: 4 } }
    })
  }, [
    { id: 1, display_name: "Member A", role_title: "Consultant" },
    { id: 2, display_name: "Member B", role_title: "Consultant" }
  ], planningWorksheet("Hybrid"));

  assert.equal(task.mandays, 7);
  assert.equal(task.responsible_members, "Member A, Member B");
  assert.equal(task.teamAllocations.length, 2);
});
