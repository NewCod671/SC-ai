import assert from "node:assert/strict";
import test from "node:test";
import { createTeamProfileDraft, formatProfessionalRole, isTeamProfileDraftDirty, normalizeProfileLevel } from "../shared/team-profile.js";

test("Team Profile requires and normalizes a level", () => {
  assert.equal(normalizeProfileLevel(""), null);
  assert.equal(normalizeProfileLevel(" 2 "), "2");
  assert.equal(normalizeProfileLevel("e"), null);
  assert.equal(normalizeProfileLevel("Level 3"), null);
  assert.equal(normalizeProfileLevel("1.5"), null);
  assert.equal(normalizeProfileLevel("0"), null);
  assert.equal(normalizeProfileLevel("1000"), null);
  assert.equal(normalizeProfileLevel("x".repeat(80)), null);
});

test("professional roles include the level exactly once", () => {
  assert.equal(formatProfessionalRole("Consultant", "3"), "Consultant Level 3");
  assert.equal(formatProfessionalRole("Project Manager Level 1", "1"), "Project Manager Level 1");
  assert.equal(formatProfessionalRole("Internship", "1"), "Internship Level 1");
});

test("Team Profile edit draft stays tied to its source member until explicitly changed", () => {
  const profile = {
    display_name: "Fixture Member",
    title: "Consultant",
    level: "Level 2",
    work_phone: "+1 202 555 0101",
    work_email: "fixture@example.com",
    languages_json: "[\"Thai\",\"English\"]",
    skills_json: "[\"Audit\"]",
    certifications_json: "[]"
  };
  const draft = createTeamProfileDraft(profile);
  assert.equal(draft.displayName, profile.display_name);
  assert.equal(draft.skills, "Audit");
  assert.equal(draft.workPhone, profile.work_phone);
  assert.equal(draft.workEmail, profile.work_email);
  assert.equal("languages" in draft, false);
  assert.equal(isTeamProfileDraftDirty(profile, draft), false);
  assert.equal(isTeamProfileDraftDirty(profile, { ...draft, displayName: "Another Fixture" }), true);
  assert.equal(isTeamProfileDraftDirty(profile, { ...draft, workEmail: "" }), true);
});
