import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import { buildChecklistAuditReport, buildIAClose } from "../server/audit-report.js";
import { exportMarkdownProjectDocument } from "../server/documents.js";
import { parseSectionItems, rebuildMarkdown, reportSections, serializeSectionItems } from "../shared/report-sections.js";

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

test("reportSections and rebuildMarkdown preserve sections across Audit Report and IACLOSE edits", () => {
  const project = { id: "SC202512-03-ECQSG", name: "Empyrion Digital ISMS", client: "Empyrion Digital" };
  const assessment = {
    current_version: 1,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: { company: "Empyrion Digital", departments: ["IT"] },
    controls: [{ id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [{ control_id: "A.5.9", rationale: "Missing DocuSign.", audit: { category: "nc_minor" } }]
  }];

  for (const built of [buildChecklistAuditReport(project, assessment, runs, []), buildIAClose(project, assessment, runs, [])]) {
    const sections = reportSections(built.content);
    assert.equal(rebuildMarkdown(sections), built.content);
  }

  const edited = reportSections("Intro paragraph\n\n## Findings\n- Item A").map((sec, idx) => (
    idx === 0 ? { ...sec, title: "Executive Summary", explicitHeading: true, body: "Updated intro   \nline 2" } :
    idx === 1 ? { ...sec, title: "   " } : sec
  ));
  const rebuilt = rebuildMarkdown(edited);
  assert.ok(rebuilt.includes("## Executive Summary\n\nUpdated intro   \nline 2"));
  assert.ok(rebuilt.includes("## Untitled Section\n\n- Item A"));
});

test("exportMarkdownProjectDocument accepts colon and hyphen key-value edits in IACLOSE PPTX", async () => {
  const project = { id: "SC202512-03-ECQSG", name: "Empyrion Digital ISMS", client: "Empyrion Digital" };
  const assessment = {
    current_version: 1,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: { company: "Empyrion Digital", departments: ["IT"] },
    controls: [{ id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: []
  }];

  const built = buildIAClose(project, assessment, runs, []);
  const editedMarkdown = built.content
    .replace("Region — [TO BE CONFIRMED]", "Region: Thailand")
    .replace("Delivery mode — [TO BE CONFIRMED]", "Delivery mode - Onsite")
    .replace("Engagement Type — [TO BE CONFIRMED]", "Engagement Type - Hybrid");

  const exported = await exportMarkdownProjectDocument(editedMarkdown, built.title, project, "pptx", { fullPresentation: true });
  const zip = await JSZip.loadAsync(exported.buffer);
  const slideFiles = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  const allXml = (await Promise.all(slideFiles.map(name => zip.file(name).async("string")))).join("\n");
  assert.ok(allXml.includes("Thailand"), "Colon-edited region should appear in PPTX");
  assert.ok(allXml.toUpperCase().includes("ONSITE"), "Hyphen-edited delivery mode should appear in PPTX");
  assert.ok(allXml.includes("Hybrid"), "Hyphen-edited engagement type should appear in PPTX");
});

test("parseSectionItems and serializeSectionItems round-trip all 14 IACLOSE sections and preserve field edits", () => {
  const project = { id: "SC202512-03-ECQSG", name: "Empyrion Digital ISMS", client: "Empyrion Digital" };
  const assessment = {
    current_version: 2,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: { company: "Empyrion Digital", departments: ["IT", "HR"] },
    controls: [
      { id: "9.1", requirement: "9.1 Monitoring, measurement, analysis and evaluation", department: "IT" },
      { id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }
    ]
  };
  const runs = [{
    revision: 2,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [
      { control_id: "9.1", rationale: "Missing scoring weighting.", audit: { category: "nc_minor" } },
      { control_id: "A.5.9", rationale: "Missing DocuSign.", audit: { category: "ofi" } }
    ]
  }];

  const built = buildIAClose(project, assessment, runs, []);
  for (const sec of reportSections(built.content)) {
    const items = parseSectionItems(sec.body);
    assert.ok(items.length > 0, `Expected parsed items in section ${sec.title}`);
    assert.equal(serializeSectionItems(items), sec.body, `Round-trip mismatch in section ${sec.title}`);
  }

  const timeline = reportSections(built.content).find(s => s.title === "02 Timeline");
  const timelineItems = parseSectionItems(timeline.body);
  assert.equal(timelineItems[0].kind, "kv");
  assert.equal(timelineItems[0].label, "01 Audit Plan");
  timelineItems[0].value = "2026-08-01 — Scope confirmed";
  assert.ok(serializeSectionItems(timelineItems).includes("01 Audit Plan — 2026-08-01 — Scope confirmed"));
});

test("both reports use only current completed findings from the selected provider", async () => {
  const {buildChecklistAuditReport}=await import("../server/audit-report.js");
  const assessment={current_version:4,processing_mode:"codex",controls:[{id:"4.1",requirement:"Context"}]};
  const run={revision:4,processing_mode:"codex",stale:false,status:"completed",results:[{control_id:"4.1",audit:{category:"ofi"},rationale:"Current finding"}]};
  const other={...run,results:[{...run.results[0],rationale:"Excluded finding"}]};
  for(const build of [buildChecklistAuditReport,buildIAClose]){
    const {content}=build({name:"Test"},assessment,[run,{...other,status:"cancelled"},{...other,processing_mode:"standard"},{...other,stale:true}]);
    assert.match(content,/Current finding/);
    assert.doesNotMatch(content,/Excluded finding/);
  }
});

test("buildWorkflowContext populates IA Close and Audit Report fields from upstream workflow stages", async () => {
  const { buildWorkflowContext } = await import("../server/project-workflow-context.js");
  const project = { id: "SC2026-99", name: "Acme ISMS", client: "Acme Legacy" };
  const plan = {
    scope: "ISMS for Corporate IT",
    in_scope_departments: "IT, HR, Security",
    audit_locations: "123 Cyber Tower, Bangkok",
    delivery_mode: "Hybrid",
    total_mandays: 5,
    prepared_by: "Alice Lead",
    proposal_revision: "2.1",
    manload_project_code: "SC-ACME-01",
    manload_customer_name: "Acme Manload",
    primary_storage: "AWS S3, SharePoint",
    third_parties: "Microsoft 365"
  };
  const phases = [
    { phase_name: "Audit Plan & Kick-off", start_date: "2026-06-01", end_date: "2026-06-01", mandays: 1 },
    { phase_name: "Audit Activity & Interviews", start_date: "2026-06-10", end_date: "2026-06-12", mandays: 3 },
    { phase_name: "Audit Closing Meeting", start_date: "2026-06-15", end_date: "2026-06-15", mandays: 0.5 },
    { phase_name: "Audit Report Delivery", start_date: "2026-06-22", end_date: "2026-06-22", mandays: 0.5 },
    { phase_name: "CAR Response Due", start_date: "2026-07-05", end_date: "2026-07-05", mandays: 0 }
  ];
  const team = [{ display_name: "Alice", role_title: "Lead Auditor" }];
  const brief = { standard: "ISO/IEC 27001:2022" };
  const dossier = {
    client: { registeredName: "Acme Security Co., Ltd.", country: "Thailand" },
    engagement: { project_code: "OLD-DOSSIER-CODE" }
  };
  const interviewees = [
    { control_ref: "A.5.9", interviewee_name: "Jane Doe, CISO; John, IT" },
    { control_ref: "A.5.10", interviewee_name: "Suda" }
  ];

  const ctx = buildWorkflowContext({ project, plan, phases, team, brief, dossier, interviewees });
  assert.equal(ctx.organization, "Acme Security Co., Ltd.");
  assert.equal(ctx.projectCode, "SC-ACME-01");
  assert.equal(ctx.revision, "2.1");
  assert.equal(ctx.country, "Thailand");
  assert.equal(ctx.siteAddress, "123 Cyber Tower, Bangkok");
  assert.equal(ctx.departments, "IT, HR, Security");
  assert.equal(ctx.departmentList.length, 3);
  assert.equal(ctx.timeline.auditPlanDate, "2026-06-01");
  assert.equal(ctx.timeline.auditActivityDate, "2026-06-10 to 2026-06-12");
  assert.equal(ctx.timeline.closingMeetingDate, "2026-06-15");
  assert.equal(ctx.timeline.auditReportDate, "2026-06-22");
  assert.equal(ctx.timeline.carDueDate, "2026-07-05");
  assert.equal(ctx.timeline.auditDuration, "3 manday(s)");

  const assessment = {
    current_version: 1,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: {},
    controls: [{ id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [{ control_id: "A.5.9", rationale: "Missing asset owner.", audit: { category: "nc_minor" } }]
  }];

  const iaClose = buildIAClose(project, assessment, runs, [], ctx);
  assert.match(iaClose.content, /Document code — SC-ACME-01/);
  assert.match(iaClose.content, /Organization — Acme Security Co\., Ltd\./);
  assert.match(iaClose.content, /Region — Thailand/);
  assert.match(iaClose.content, /Prepared By — Alice Lead/);
  assert.match(iaClose.content, /01 Audit Plan — 2026-06-01/);
  assert.match(iaClose.content, /02 Audit Activity — 2026-06-10 to 2026-06-12/);
  assert.match(iaClose.content, /03 Audit Closing Meeting — 2026-06-15/);
  assert.match(iaClose.content, /04 Audit Report — 2026-06-22/);
  assert.match(iaClose.content, /CAR\) by 2026-07-05/);
  assert.match(iaClose.content, /Duration — 3 manday\(s\)/);
  assert.match(iaClose.content, /03 Primary Storage — AWS S3, SharePoint/);
  assert.match(iaClose.content, /04 3rd Parties — Microsoft 365/);
  assert.match(iaClose.content, /Site Address — 123 Cyber Tower, Bangkok/);

  const auditReport = buildChecklistAuditReport(project, assessment, runs, [], ctx);
  assert.match(auditReport.content, /Audit team — Alice \(Lead Auditor\)/);
  assert.match(auditReport.content, /Auditee names and roles — Jane Doe, CISO; John, IT; Suda/);
  assert.match(auditReport.content, /Locations — 123 Cyber Tower, Bangkok/);
  assert.match(auditReport.content, /Audit dates — 2026-06-10 to 2026-06-12/);
});

test("parseSectionItems and serializeSectionItems round-trip all Audit Report sections cleanly", () => {
  const project = { id: "SC2026-88", name: "Acme Audit Report", client: "Acme Corp" };
  const assessment = {
    current_version: 1,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: { company: "Acme Corp", departments: ["IT", "HR"], auditor: "Alice" },
    controls: [{ id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [{ control_id: "A.5.9", rationale: "Missing asset owner.", audit: { category: "nc_minor" } }]
  }];

  const report = buildChecklistAuditReport(project, assessment, runs, []);
  assert.match(report.content, /\| No \| Clause ISMS\/Annex A \| Result \| Findings \/ Objective Evidence \| Impact \|/);
  assert.match(report.content, /\| 1 \| Annex A 5\.9 — Inventory of information assets \| Minor NC \| Missing asset owner\. \| Risk: \[TO BE CONFIRMED\] · Impact: \[TO BE CONFIRMED\] \|/);
  const sections = reportSections(report.content);
  assert.ok(sections.length >= 6);
  for (const sec of sections) {
    const items = parseSectionItems(sec.body);
    assert.ok(items.length > 0, `Expected parsed items in Audit Report section ${sec.title}`);
    assert.equal(serializeSectionItems(items), sec.body, `Round-trip mismatch in Audit Report section ${sec.title}`);
  }
});

test("parseSummaryDashboard builds File 6.1 Dashboard overview tables and locks summary metric items", async () => {
  const { parseSummaryDashboard, isReadOnlySummaryItem } = await import("../shared/report-sections.js");
  const project = { id: "SC2026-88", name: "Acme Audit Report", client: "Acme Corp" };
  const assessment = {
    current_version: 1,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: { company: "Acme Corp", departments: ["IT", "HR"], auditor: "Alice" },
    controls: [
      { id: "4.1", requirement: "4.1 Understanding the organization", department: "IT" },
      { id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }
    ]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [
      { control_id: "4.1", rationale: "Defined.", audit: { category: "comply" } },
      { control_id: "A.5.9", rationale: "Missing asset owner.", audit: { category: "nc_minor" } }
    ]
  }];

  const report = buildChecklistAuditReport(project, assessment, runs, []);
  const summarySection = reportSections(report.content).find(s => /summary/i.test(s.title));
  assert.ok(summarySection);

  const overview = parseSummaryDashboard(summarySection.lines);
  assert.ok(overview);
  assert.deepEqual(overview.combinedRows[0].values, [1, 1, 0, 0, 0]);
  assert.equal(overview.combinedRows[0].compliancePct, "100%");
  assert.deepEqual(overview.combinedRows[1].values, [1, 0, 0, 1, 0]);
  assert.equal(overview.combinedRows[1].compliancePct, "0%");
  assert.deepEqual(overview.combinedRows[2].values, [2, 1, 0, 1, 0]);
  assert.equal(overview.combinedRows[2].compliancePct, "50%");
  assert.equal(overview.totalSummary.total, 2);
  assert.equal(overview.totalSummary.clauseTotal, 1);
  assert.equal(overview.totalSummary.annexTotal, 1);
  assert.equal(overview.totalSummary.complyPct, "50%");
  assert.equal(overview.totalSummary.minorPct, "50%");
  assert.equal(overview.totalSummary.compliancePct, "50%");
  assert.equal(overview.clauseRows[0].label, "4. Context");
  assert.equal(overview.clauseRows[0].status, "✓ Fully Comply");
  assert.equal(overview.annexRows[0].label, "A5 Organizational");
  assert.equal(overview.annexRows[0].status, "⚠ NC-Minor");

  const items = parseSectionItems(summarySection.body);
  const section4Item = items.find(i => i.kind === "kv" && /Section 4/i.test(i.label));
  const clausesResultsItem = items.find(i => i.kind === "kv" && /Clauses results/i.test(i.label));
  const comparisonItem = items.find(i => i.kind === "kv" && /Comparison with prior gap/i.test(i.label));
  assert.equal(isReadOnlySummaryItem(summarySection.title, section4Item), true);
  assert.equal(isReadOnlySummaryItem(summarySection.title, clausesResultsItem), true);
  assert.equal(isReadOnlySummaryItem(summarySection.title, comparisonItem), false);
});

test("exportReportTemplate preserves original Summary prose and inserts File 6.1 Dashboard tables without blank page break", async () => {
  const JSZip = (await import("jszip")).default;
  const { DOMParser } = await import("@xmldom/xmldom");
  const { exportReportTemplate } = await import("../server/audit-report-template.js");
  const project = { id: "SC2026-88", name: "Acme Audit Report", client: "Acme Corp" };
  const assessment = {
    current_version: 1,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: { company: "Acme Corp", departments: ["IT"], auditor: "Alice" },
    controls: [
      { id: "4.1", requirement: "4.1 Understanding the organization", department: "IT" },
      { id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }
    ]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [
      { control_id: "4.1", rationale: "Defined.", audit: { category: "comply" } },
      { control_id: "A.5.9", rationale: "Missing asset owner.", audit: { category: "nc_minor" } }
    ]
  }];

  const report = buildChecklistAuditReport(project, assessment, runs, []);
  const buf = await exportReportTemplate(report.content, project);
  const zip = await JSZip.loadAsync(buf);
  const docXml = await zip.file("word/document.xml").async("string");
  const doc = new DOMParser().parseFromString(docXml, "application/xml");
  const body = doc.getElementsByTagName("w:body")[0];
  const children = Array.from(body.childNodes);

  const summaryIdx = children.findIndex(n => n.nodeName === "w:p" && n.textContent.includes("5. Summary"));
  assert.ok(summaryIdx >= 0);
  const p315Text = children[summaryIdx + 1].textContent.replace(/\s+/g, " ").trim();
  const p316Text = children[summaryIdx + 2].textContent.replace(/\s+/g, " ").trim();
  assert.match(p315Text, /From the risk assessment and the establishment of the Information Security Management System \(ISMS\)/);
  assert.ok(!/Minor NC —|C — \d+/.test(p315Text), "Summary prose before charts must not be overwritten by metric dump");
  assert.equal(p316Text, "The number of requirements that need improvement compared to the total control processes.");

  const firstOverviewTblIdx = children.findIndex(n => n.nodeName === "w:tbl" && n.textContent.includes("COMBINED OVERVIEW"));
  assert.ok(firstOverviewTblIdx > summaryIdx);
  const prevNode = children[firstOverviewTblIdx - 1];
  assert.equal(prevNode.getElementsByTagName("w:br").length, 0, "Must not insert a hard page break before Dashboard tables");

  assert.ok(docXml.includes("COMBINED OVERVIEW  |  Full Internal Audit Summary"));
  assert.ok(docXml.includes("COMPLY = 1  (50%)"));
  assert.ok(docXml.includes("AUDIT FINDINGS OVERVIEW  |  Clause 4–10 by Section"));
  assert.ok(docXml.includes("AUDIT FINDINGS OVERVIEW  |  Annex A by Domain"));
  assert.ok(docXml.includes("4. Context"));
  assert.ok(docXml.includes("✓ Fully Comply"));
  assert.ok(docXml.includes('w:fill="283593"'));
  assert.ok(docXml.includes('w:fill="1B5E20"'));
});

test("parseAuditReportDocx round-trips exported Audit Report DOCX with findings table, Dashboard summary, merge, and re-export", async () => {
  const JSZip = (await import("jszip")).default;
  const { exportReportTemplate, mergeAuditReportMarkdown, parseAuditReportDocx } = await import("../server/audit-report-template.js");
  const { parseSummaryDashboard } = await import("../shared/report-sections.js");
  const project = { id: "SC2026-88", name: "Acme Audit Report", client: "Acme Corp" };
  const assessment = {
    current_version: 1,
    standard_name: "ISO/IEC 27001:2022",
    standard_version: "2022",
    context: { company: "Acme Corp", departments: ["IT"], auditor: "Alice" },
    controls: [
      { id: "4.1", requirement: "4.1 Understanding the organization", department: "IT" },
      { id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }
    ]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [
      { control_id: "4.1", rationale: "Defined.", audit: { category: "comply" } },
      { control_id: "A.5.9", rationale: "Missing asset owner.", audit: { category: "nc_minor" } }
    ]
  }];

  const report = buildChecklistAuditReport(project, assessment, runs, []);
  const buf = await exportReportTemplate(report.content, project);
  const parsed = await parseAuditReportDocx(buf, "Imported Acme Report");
  assert.match(parsed.title, /Acme Corp/);

  const sections = reportSections(parsed.contentMarkdown);
  const findingsSec = sections.find(s => /4 audit findings/i.test(s.title));
  assert.ok(findingsSec);
  assert.match(findingsSec.body, /\| No \| Clause ISMS\/Annex A \| Result \| Findings \/ Objective Evidence \| Impact \|/);
  assert.match(findingsSec.body, /Annex A 5\.9/);
  assert.match(findingsSec.body, /Missing asset owner\./);
  assert.match(findingsSec.body, /Risk: .*Impact:/);

  const summarySec = sections.find(s => /5 summary/i.test(s.title));
  assert.ok(summarySec);
  const overview = parseSummaryDashboard(summarySec.lines);
  assert.ok(overview);
  assert.equal(overview.totalSummary.total, 2);
  assert.equal(overview.clauseRows[0].label, "4. Context");
  assert.equal(overview.annexRows[0].label, "A5 Organizational");

  const editedImport = parsed.contentMarkdown
    .replace("Missing asset owner.", "Updated asset owner evidence from Word.")
    .replace(/## 6 Conclusion\n[\s\S]*$/, "## 6 Conclusion\nUpdated conclusion from Word.");
  const merged = mergeAuditReportMarkdown(editedImport, report.content);
  assert.match(merged, /Updated asset owner evidence from Word\./);
  assert.match(merged, /Updated conclusion from Word\./);
  assert.match(merged, /Section 4 — 1 \/ 1 \/ 0 \/ 0 \/ 0/);

  const reexportedBuf = await exportReportTemplate(merged, project);
  const reexportedZip = await JSZip.loadAsync(reexportedBuf);
  const reexportedXml = await reexportedZip.file("word/document.xml").async("string");
  assert.ok(reexportedXml.includes("Updated asset owner evidence from Word."));
  assert.ok(reexportedXml.includes("Updated conclusion from Word."));
  assert.ok(reexportedXml.includes("COMBINED OVERVIEW"));
});
