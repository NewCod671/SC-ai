import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { exportPlanningProjectDocument } from "../server/documents.js";

test("kickoff presentation uses saved scope and assigned team", async () => {
  const output = await exportPlanningProjectDocument("kickoff", {
    project: { id: "DEMO-1", name: "Demo Project", client: "Demo Customer" },
    plan: {}, brief: { project_scope: "Review an example process" },
    team: [{ id: 1, display_name: "Demo Member", role_title: "Coordinator" }],
    phases: [{id:1,section_id:1,phase_code:"A1",phase_name:"Kick off meeting",start_date:"2026-12-01",end_date:"2026-12-01",mandays:1,onsite_days:1,offsite_days:0,member_allocations:"{}"}],
    sections: [{id:1,section_name:"Phase 1",duration_days:5}]
  });
  const zip = await JSZip.loadAsync(output.buffer);
  const slides = await Promise.all(Object.values(zip.files)
    .filter(file => /^ppt\/slides\/slide\d+\.xml$/.test(file.name))
    .map(file => file.async("string")));
  assert.match(slides.join(""), /Review an example process/);
  assert.match(slides.join(""), /Demo Member/);
});
