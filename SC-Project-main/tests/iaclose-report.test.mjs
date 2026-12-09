import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { buildIAClose } from "../server/audit-report.js";
import { exportMarkdownProjectDocument } from "../server/documents.js";

test("buildIAClose produces all 14 PDF-aligned sections and sorts findings into Clauses and Annex table", () => {
  const project = { id: "SC202512-03-ECQSG", name: "Empyrion Digital ISMS", client: "Empyrion Digital" };
  const assessment = {
    current_version: 3,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "SC-V1",
    context: {
      company: "Empyrion Digital",
      business_type: "Data Center & Cloud",
      departments: ["IT", "HR", "Legal"],
      auditor: "ECQ Team"
    },
    controls: [
      { id: "9.1", requirement: "9.1 Monitoring, measurement, analysis and evaluation", department: "IT" },
      { id: "A.5.9", requirement: "5.9 Inventory of information and other associated assets", department: "IT" },
      { id: "A.5.16", requirement: "5.16 Identity management", department: "HR" },
      { id: "4.1", requirement: "4.1 Understanding the organization", department: "Management" }
    ]
  };
  const runs = [{
    revision: 3,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [
      { control_id: "9.1", rationale: "Scoring methodology inconsistent across BCP risk forms.", audit: { category: "nc_minor" } },
      { control_id: "A.5.9", rationale: "Asset inventory missing storage cabinet | DocuSign.", audit: { category: "nc_major" } },
      { control_id: "A.5.16", rationale: "Former employee account not disabled promptly.", audit: { category: "ofi" } },
      { control_id: "4.1", rationale: "Context documented.", audit: { category: "comply" } }
    ]
  }];

  const doc = buildIAClose(project, assessment, runs, []);
  assert.equal(doc.title, "IACLOSE — Empyrion Digital ISMS");
  const expectedHeadings = [
    "## Cover",
    "## Statement of Engagement",
    "## Agenda",
    "## 01 Project Detail",
    "## Internal Audit Objectives",
    "## Scope",
    "## 02 Timeline",
    "## 03 Assessment Methods",
    "## 04 Code of Conduct",
    "## Assessment Criteria",
    "## 05 Summary of Findings",
    "## Clauses and Annex",
    "## Conclusion",
    "## Thank You"
  ];
  for (const heading of expectedHeadings) {
    assert.ok(doc.content.includes(heading), `Missing heading: ${heading}`);
  }
  const majorIdx = doc.content.indexOf("| Annex A.5.9 — Inventory of information and other associated assets | Major | Asset inventory missing storage cabinet / DocuSign. |");
  const minorIdx = doc.content.indexOf("| Clause 9.1 — Monitoring, measurement, analysis and evaluation | Minor | Scoring methodology inconsistent across BCP risk forms. |");
  const ofiIdx = doc.content.indexOf("| Annex A.5.16 — Identity management | OFI | Former employee account not disabled promptly. |");
  assert.ok(majorIdx > -1 && minorIdx > -1 && ofiIdx > -1, "Expected Major, Minor, and OFI rows in Clauses and Annex table");
  assert.ok(majorIdx < minorIdx && minorIdx < ofiIdx, "Findings should be ordered Major -> Minor -> OFI");
});

test("exportMarkdownProjectDocument renders ECQ-styled IACLOSE PowerPoint preserving user edits", async () => {
  const project = { id: "SC202512-03-ECQSG", name: "Empyrion Digital ISMS", client: "Empyrion Digital" };
  const assessment = {
    current_version: 1,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: { company: "Empyrion Digital", departments: ["IT", "HR"] },
    controls: [{ id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [{ control_id: "A.5.9", rationale: "Missing DocuSign in asset register.", audit: { category: "nc_minor" } }]
  }];

  const built = buildIAClose(project, assessment, runs, []);
  const editedMarkdown = built.content.replace("Region — [TO BE CONFIRMED]", "Region — Singapore") +
    "\n\n## Custom Closing Note\n\n- Follow-up workshop scheduled for next Tuesday.";

  const exported = await exportMarkdownProjectDocument(editedMarkdown, built.title, project, "pptx", { fullPresentation: true });
  assert.equal(exported.extension, "pptx");
  assert.ok(Buffer.isBuffer(exported.buffer) && exported.buffer.length > 5000);

  const zip = await JSZip.loadAsync(exported.buffer);
  const slideFiles = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  assert.equal(slideFiles.length, 15, "14 IAClose sections + 1 custom section = 15 slides");
  const allXml = (await Promise.all(slideFiles.map(name => zip.file(name).async("string")))).join("\n");
  assert.ok(allXml.includes("Empyrion Digital"), "Organization name should appear in PPTX");
  assert.ok(allXml.includes("Singapore"), "Edited region should appear in PPTX");
  assert.ok(allXml.includes("Custom Closing Note"), "Custom user section should render in PPTX");
});
