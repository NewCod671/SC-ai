import test from "node:test";
import assert from "node:assert/strict";
import { buildManloadRows, detectScopeWarnings, deterministicSizingMultiplier, normalizeRequiredRoles, recommendManloadTeamSize, validateTeamProfileSelection } from "../server/llm/manload-estimator.js";

const template = {
  team: [
    { name: "PM", role: "Project Manager Level 1", slot: 0 },
    { name: "Consultant", role: "Consultant Level 2", slot: 2 }
  ],
  sheets: {
    onsite: { sections: [{ name: "Phase 1", durationDays: 30, tasks: [{ code: "A1", description: "Kickoff", paymentTerms: "", allocations: { PM: { offsiteDays: 0.5, onsiteDays: "" }, Consultant: { offsiteDays: 1, onsiteDays: "" } } }] }] },
    offsite: { sections: [{ name: "Phase 1", durationDays: 30, tasks: [{ code: "A1", description: "Kickoff", paymentTerms: "", allocations: { PM: { offsiteDays: 0.5, onsiteDays: "" }, Consultant: { offsiteDays: 1, onsiteDays: "" } } }] }] }
  }
};
const team = [{ id: 10, role_title: "Project Manager Level 1", position: 0 }, { id: 12, role_title: "Consultant Level 2", position: 2 }];

test("reference scope of 13 departments and 16 people uses the baseline multiplier", () => {
  assert.equal(deterministicSizingMultiplier({ scope: { department_count: 13, headcount_in_scope: 16 } }), 1);
});

test("Manload rows scale phase duration and role allocations across both worksheets", () => {
  const result = buildManloadRows({ template, team, overallMultiplier: 1.5 });
  assert.equal(result.sections[0].durationDays, 45);
  assert.equal(result.rows[0].memberAllocations.onsiteSheet["10"].offsiteDays, 1);
  assert.equal(result.rows[0].memberAllocations.offsiteSheet["12"].offsiteDays, 1.5);
  assert.equal(result.totalManDays, 2.5);
});


test("role matching reserves the consultant allocation before filling unmatched slots", () => {
  const swapped = [
    { id: 20, role_title: "Consultant", position: 0 },
    { id: 21, role_title: "", position: 2 }
  ];
  const result = buildManloadRows({ template, team: swapped, overallMultiplier: 1 });
  for (const sheet of Object.values(result.rows[0].memberAllocations)) {
    assert.equal(sheet["20"].offsiteDays, 1);
    assert.equal(sheet["21"].offsiteDays, 0.5);
  }
  assert.equal(result.totalManDays, 1.5);
});

test("team size recommendation uses explicit scope and remains within supported bounds", () => {
  assert.equal(recommendManloadTeamSize({ scope: { department_count: 13, headcount_in_scope: 16 } }, "M"), 4);
  assert.ok(recommendManloadTeamSize({ scope: { department_count: 100, headcount_in_scope: 1000 } }, "L") <= 8);
  assert.ok(recommendManloadTeamSize({}, "S") >= 4);
});


test("required SOW roles are normalized, deduplicated and bounded", () => {
  const roles = normalizeRequiredRoles([
    { role: " Security Consultant ", skills: ["Web", "Web", 3], reason: "SOW requires security testing" },
    { role: "security consultant", skills: ["Duplicate"] },
    { role: "", skills: [] },
    null
  ]);
  assert.equal(roles.length, 1);
  assert.equal(roles[0].role, "Security Consultant");
  assert.deepEqual(roles[0].skills, ["Web"]);
});

test("Team Profile matching requires role evidence and rejects duplicates or weak matches", () => {
  const profiles = [
    { id: 10, title: "Security Consultant", skills_json: '["ISO 27001", "ISMS Implementation"]', experience: "ISMS implementation" },
    { id: 12, title: "Project Coordinator", skills_json: '["Project Management"]', experience: "Project coordination" },
    { id: 15, title: "Internal Auditor", skills_json: '["Audit Planning", "Evidence Collection"]', experience: "Internal audit delivery" }
  ];
  const roles = [
    { role: "ISO/IEC 27001 Lead Consultant", skills: ["ISO 27001", "ISMS Implementation"] },
    { role: "Internal Auditor", skills: ["Audit Planning", "Evidence Collection"] }
  ];
  assert.deepEqual(validateTeamProfileSelection([
    { profileId: 10, matchedRole: "ISO/IEC 27001 Lead Consultant" },
    { profileId: 10, matchedRole: "Internal Auditor" },
    { profileId: 12, matchedRole: "Internal Auditor" },
    { profileId: 15, matchedRole: "Internal Auditor" },
    { profileId: 999, matchedRole: "Internal Auditor" }
  ], profiles, 2, roles), [10, 15]);
  assert.deepEqual(validateTeamProfileSelection([], profiles, 4, roles), []);
  assert.deepEqual(validateTeamProfileSelection([{ profileId: 10, matchedRole: "ISO/IEC 27001 Lead Consultant" }], profiles, 0, roles), []);
});


test("scope warning detection recognizes additional standards and governance requirements", () => {
  assert.equal(detectScopeWarnings("ISO/IEC 27701").length, 1);
  assert.equal(detectScopeWarnings("ISO 20000-1").length, 1);
  assert.equal(detectScopeWarnings("ITG requirements").length, 1);
  assert.equal(detectScopeWarnings("NIST Cybersecurity and Cyber Resilience").length, 1);
  assert.equal(detectScopeWarnings("ISO/IEC 27001:2022 only").length, 0);
});

test("unsaved team allocations remap to saved member IDs on both worksheets", async () => {
  const { remapManloadDraftAllocations } = await import("../shared/manload.js");
  const existing = { offsiteDays: "2", onsiteDays: "" };
  const newOnsite = { offsiteDays: "", onsiteDays: "1.5" };
  const newOffsite = { offsiteDays: "3", onsiteDays: "0" };
  const draft = {
    onsiteSheet: { 7: existing, "draft-added": newOnsite, "draft-removed": existing },
    offsiteSheet: { "draft-added": newOffsite }
  };
  const saved = remapManloadDraftAllocations(draft, new Map([["draft-added", 39]]));
  assert.deepEqual(saved, {
    onsiteSheet: { 7: existing, 39: newOnsite },
    offsiteSheet: { 39: newOffsite }
  });
  assert.deepEqual(draft.onsiteSheet["draft-added"], newOnsite);
  assert.deepEqual(remapManloadDraftAllocations(saved, new Map()), saved);
});
