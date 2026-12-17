import { standardName } from "../shared/iaclose-standard.js";
import { assessmentResult } from "../shared/assessment-result.js";
const pending = "[TO BE CONFIRMED]";
const grades = {
  comply: "C",
  ofi: "OFI",
  nc_minor: "Minor NC",
  nc_major: "Major NC",
  needs_review: "Needs Review",
  not_applicable: "N/A"
};

function sourceField(documents, labels) {
  for (const label of labels) for (const document of documents) {
    for (const line of document.text.split(/\r?\n/)) {
      const field = line.replace(/^\s*(?:[-*]\s+)?/, "").replaceAll("**", "").match(/^(.+?)\s*[:—]\s*(.+)$/);
      if (!field || field[1].trim().toLowerCase()!==label.toLowerCase()) continue;
      const value = field[2].trim();
      if (value && !/^\[|^(?:TBD|TBC|N\/A)$/i.test(value)) return value;
    }
  }
  return "";
}

function escapeCell(value) {
  return String(value ?? "").replace(/\r?\n+/g, " ").replace(/\|/g, "/").trim();
}

function formatClauseTitle(id, requirement) {
  const firstLine = String(requirement || "").split(/\r?\n/)[0].replace(/\s+/g, " ").trim();
  const isAnnex = /^A\.?/i.test(String(id || ""));
  const num = String(id || "").replace(/^A\.?/i, "");
  const escapedNum = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const stripped = firstLine
    .replace(new RegExp(`^(?:Annex\\s+A\\s+|Clause\\s+)?(?:A\\.?\\s*)?${escapedNum}(?:\\s*[—:\\-–]\\s*|\\s+)`, "i"), "")
    .trim();
  const prefix = isAnnex ? `Annex A ${num}` : `Clause ${id}`;
  return stripped ? `${prefix} — ${stripped}` : prefix;
}

function checklistResults(assessment, runs) {
  const revision = assessment.current_version;
  const run = assessmentResult(runs, assessment.processing_mode ? assessment : {...assessment, processing_mode:runs.at(-1)?.processing_mode || "standard"});
  const controls = new Map(assessment.controls.map(control => [control.id, control]));
  const results = new Map((run?.results || []).filter(row => controls.has(row.control_id)).map(row => [row.control_id, row]));
  const failed = new Set([...(run?.analysis_plan?.failed_control_ids || []), ...(run?.analysis_plan?.skipped_control_ids || [])]);
  const counts = Object.fromEntries(Object.keys(grades).map(key => [key, 0]));
  const chartCounts = { Clauses:[0,0,0,0], "Annex A":[0,0,0,0] };
  const cases = [];
  const groups = {};
  const findings = [];
  const findingItems = [];
  const unresolved = [];
  for (const [id, control] of controls) {
    const group = id.match(/^(A\.?)?(\d+)/i);
    const key = group ? (group[1] ? "A" : "")+group[2] : "Other";
    const totals = groups[key] ??= [0,0,0,0,0];
    totals[0]++;
    const row = results.get(id);
    const category = failed.has(id) ? undefined : row?.audit?.category;
    if (!Object.hasOwn(grades, category)) {
      unresolved.push(`${id} (unassessed)`);
      continue;
    }
    counts[category]++;
    const chartIndex = ["comply","ofi","nc_minor","nc_major"].indexOf(category);
    if (chartIndex >= 0) totals[chartIndex+1]++;
    if (chartIndex >= 0) chartCounts[/^A\.?\d/i.test(id) ? "Annex A" : "Clauses"][chartIndex]++;
    if (category === "needs_review") {
      unresolved.push(id);
      continue;
    }
    if (["nc_minor", "nc_major", "ofi"].includes(category)) {
      const rankMap = { nc_major: 0, nc_minor: 1, ofi: 2 };
      const evidenceText = [
        row.rationale?.trim() || row.audit?.reason || pending,
        row.audit?.requirement_gap ? `Requirement gap: ${row.audit.requirement_gap}` : "",
        row.recommendation ? `Recommendation: ${row.recommendation}` : ""
      ].filter(Boolean).join(" ");
      findingItems.push({
        id,
        rank: rankMap[category] ?? 3,
        clause: formatClauseTitle(id, control.requirement),
        result: grades[category],
        evidence: evidenceText,
        impact: `Risk: ${pending} · Impact: ${pending}`
      });
      cases.push({id,grade:grades[category],topic:String(control.requirement||"").split("\n")[0].slice(0,120),
        finding:String(row.rationale || row.audit?.reason || "").slice(0,1100)});
      findings.push(
        `### ${id} — ${grades[category]}`,
        `Department — ${control.department || pending}`,
        `Audit finding — ${row.rationale?.trim() || row.audit?.reason || pending}`,
        ...(row.audit?.requirement_gap ? [`Requirement gap — ${row.audit.requirement_gap}`] : []),
        ...(row.recommendation ? [`Recommendation — ${row.recommendation}`] : [])
      );
    }
  }
  findingItems.sort((a, b) => a.rank - b.rank);
  const findingTable = findingItems.length
    ? [
        "| No | Clause ISMS/Annex A | Result | Findings / Objective Evidence | Impact |",
        "| --- | --- | --- | --- | --- |",
        ...findingItems.map((item, idx) =>
          `| ${idx + 1} | ${escapeCell(item.clause)} | ${escapeCell(item.result)} | ${escapeCell(item.evidence)} | ${escapeCell(item.impact)} |`
        )
      ].join("\n")
    : "";
  return { revision, run, controls, counts, chartCounts, findings, findingTable, unresolved, cases, groups };
}

export function chartSummary(chartCounts, groups) {
  return Object.entries(chartCounts).map(([label,values]) =>
    "- "+label+" results (C / OFI / Minor NC / Major NC) — "+values.join(" / ")).concat(Object.entries(groups || {}).map(([key,values])=>"- Section "+key+" — "+values.join(" / ")));
}

export function savedRunChartSummary(run) {
  const controls = run.results.map(row=>({id:row.control_id}));
  const assessment = {current_version:run.revision, processing_mode:run.processing_mode, controls};
  // This is an archived report. Match its recorded run, even after later edits.
  const result = checklistResults(assessment,[{...run,stale:false}]);
  return result.run ? chartSummary(result.chartCounts, result.groups) : [];
}

export function buildChecklistAuditReport(project, assessment, runs, documents = [], ctx = {}) {
  const timeline = ctx?.timeline || {};
  const fieldWithFallback = (fallback, ...labels) => sourceField(documents, labels) || fallback || pending;
  const { revision, run, controls, counts, chartCounts, findings, findingTable, unresolved, cases, groups } = checklistResults(assessment, runs);
  const context = assessment.context || {};
  const company = ctx?.organization || context.company || project.client || pending;
  const departments = (Array.isArray(context.departments) ? context.departments : String(context.departments || "").split(",")).filter(name=>!/^(all|all departments|ทุกแผนก|ทั้งหมด)$/i.test(name.trim())).join(", ");
  const field = (...labels) => sourceField(documents, labels) || pending;
  const plan = documents.find(document => document.type === "audit_plan");
  const noteCount = [...controls.keys()].filter(id => assessment.answers?.[id]?.text?.trim()).length;
  return {
    cases:run ? cases : null, counts, unresolved, groups,
    title: `Internal Audit Report — ${project.name}`,
    content: [
      "## Introduction",
      `Organization — ${company}`,
      `Business activity — ${context.business_type || field("business activity", "business type")}`,
      `Organization background — ${field("organization background", "client background", "company background")}`,
      `Project — ${project.name}`,
      "## 1 Objective",
      `Project-specific audit objectives — ${field("audit objective", "audit objectives", "project objectives")}`,
      "## 2 Guidelines and methodologies",
      `Assessment criteria — ${standardName(assessment.standard_name || ctx?.standard || pending)}`,
      `Source — Audit Checklist revision ${revision}, ${controls.size} controls, ${noteCount} with saved notes.`,
      ...documents.map(document => `Source document — ${document.title}`),
      `Assessment run — ${run?.id || pending}`,
      `Audit methods and activities performed — ${fieldWithFallback(ctx?.deliveryMode, "audit methods", "audit method", "audit approach")}`,
      "## 3 Audit analysis plan",
      `Audit team — ${ctx?.auditTeam?.length ? (context.auditor && !ctx.auditTeam.some(m => m.toLowerCase().includes(String(context.auditor).toLowerCase())) ? [context.auditor, ...ctx.auditTeam].join(", ") : ctx.auditTeam.join(", ")) : (context.auditor || fieldWithFallback(ctx?.leadAuditor, "audit team", "auditor", "lead auditor"))}`,
      `Observer — ${context.observer || pending}`,
      `Departments — ${departments || ctx?.departments || pending}`,
      `Auditee names and roles — ${fieldWithFallback(ctx?.auditees, "auditee", "auditees", "auditee names and roles")}`,
      `Assessment scope — ${context.scope || fieldWithFallback(ctx?.scope, "audit scope", "assessment scope", "project scope", "scope")}`,
      `Locations — ${fieldWithFallback(ctx?.siteAddress, "audit location", "audit locations", "assessment location", "locations")}`,
      `Audit dates — ${fieldWithFallback(timeline.auditActivityDate, "audit date", "audit dates", "assessment dates")}`,
      `Audit Plan reference — ${plan?.title || pending}`,
      `Audit schedule and detailed agenda — ${field("audit schedule", "audit agenda", "assessment agenda")}`,
      "## 4 Audit findings",
      ...(findingTable ? [findingTable] : [run ? "No OFI or nonconformity findings are recorded in the current assessment run." : "Run Assess notes on the current Checklist revision to populate findings."]),
      "## 5 Summary",
      ...(run ? [
        ...chartSummary(chartCounts, groups),
        ...Object.entries(grades).map(([key, label]) => `- ${label} — ${counts[key]}`),
        `- Unassessed — ${unresolved.length - counts.needs_review}`,
        ...(unresolved.length ? [`Controls awaiting review — ${unresolved.join(", ")}`] : [])
      ] : ["Results summary pending a current assessment run."]),
      `Comparison with prior gap assessment — ${pending}`,
      "## Conclusion",
      "Draft based on saved Checklist data. Auditor review and confirmation of the remaining report fields are pending."
    ].join("\n\n")
  };
}

function escapeTableCell(text) {
  return String(text || "").replace(/\r?\n+/g, " ").replace(/\|/g, "/").replace(/\s{2,}/g, " ").trim();
}

function requirementLabel(id, requirement = "") {
  const firstLine = String(requirement || "").split(/\r?\n/)[0].trim();
  const cleanTitle = firstLine.replace(new RegExp(`^${id.replace(/^A\./, "(?:A\\.)?").replaceAll(".", "\\.")}\\s*[-—:.]?\\s*`, "i"), "").trim();
  const prefix = id.startsWith("A.") ? `Annex ${id}` : `Clause ${id}`;
  return escapeTableCell(cleanTitle ? `${prefix} — ${cleanTitle}` : prefix);
}

function checklistFindingRows(assessment, runs) {
  const { revision, run, controls, counts, unresolved } = checklistResults(assessment, runs);
  const results = new Map((run?.results || []).filter(row => controls.has(row.control_id)).map(row => [row.control_id, row]));
  const failed = new Set([...(run?.analysis_plan?.failed_control_ids || []), ...(run?.analysis_plan?.skipped_control_ids || [])]);
  const rank = { nc_major: 0, nc_minor: 1, ofi: 2 };
  const labelByCategory = { nc_major: "Major", nc_minor: "Minor", ofi: "OFI" };
  const rows = [];
  for (const [id, control] of controls) {
    if (failed.has(id)) continue;
    const row = results.get(id);
    const category = row?.audit?.category;
    if (!Object.hasOwn(rank, category)) continue;
    const findingText = row.rationale?.trim() || row.audit?.reason || pending;
    rows.push({
      rank: rank[category],
      key: requirementLabel(id, control.requirement),
      criteria: labelByCategory[category],
      finding: escapeTableCell(findingText)
    });
  }
  rows.sort((a, b) => a.rank - b.rank);
  return { revision, run, controls, counts, unresolved, rows };
}

export function buildIAClose(project, assessment, runs, documents = [], ctx = {}) {
  const timeline = ctx?.timeline || {};
  const fieldWithFallback = (fallback, ...labels) => sourceField(documents, labels) || fallback || pending;
  const { revision, run, controls, counts, unresolved, rows } = checklistFindingRows(assessment, runs);
  const context = assessment.context || {};
  const field = (...labels) => sourceField(documents, labels) || pending;
  const company = ctx?.organization || context.company || project.client || pending;
  const stdName = standardName(assessment.standard_name || ctx?.standard || "ISO/IEC 27001:2022");
  const deptList = (Array.isArray(context.departments)
    ? context.departments.map(item => String(item).trim()).filter(Boolean)
    : String(context.departments || "").split(",").map(item => item.trim()).filter(Boolean)).filter(name=>!/^(all|all departments|ทุกแผนก|ทั้งหมด)$/i.test(name));
  const departments = deptList.join(", ");
  const auditDates = fieldWithFallback(timeline.auditActivityDate, "audit dates", "audit date", "assessment dates");
  const reportDate = fieldWithFallback(timeline.closingMeetingDate, "closing meeting date", "closing date", "audit month");
  const deliveryMode = fieldWithFallback(ctx?.deliveryMode, "engagement type", "delivery mode");
  const tableRows = rows.length
    ? rows.map(row => `| ${row.key} | ${row.criteria} | ${row.finding} |`)
    : [`| No OFI or NC findings | — | ${run ? "No OFI or nonconformity findings are recorded in the current assessment run." : "Run Assess notes on the current Checklist revision to populate findings."} |`];
  const discrepancySummary = run && unresolved.length ? `Preliminary results — ${counts.nc_major} Major NC, ${counts.nc_minor} Minor NC, ${counts.ofi} OFI. ${unresolved.length} controls pending review.` : run
    ? (rows.length
      ? `${counts.nc_major} Major NC, ${counts.nc_minor} Minor NC, and ${counts.ofi} OFI identified across ${controls.size} controls.`
      : `0 Major NC, 0 Minor NC, and 0 OFI identified across ${controls.size} controls.`)
    : pending;
  return {
    title: `IACLOSE — ${project.name}`,
    content: [
      "## Cover",
      `Document code — ${ctx?.projectCode || project.id || pending}`,
      "Meeting — CLOSING · MEETING",
      "Title — Internal Audit",
      `Organization — ${company}`,
      `Standard — ${stdName}`,
      `Date — ${reportDate}`,
      "## Statement of Engagement",
      `Headline — The project involves hiring a consultant to conduct a Internal Audit by ECQ — summarizing the organization's readiness for ${stdName} certification.`,
      `Framework — ${stdName}`,
      "Framework detail — Information Security Management System standard (ISMS · Annex A · Clauses 4–10)",
      "Program — Internal Audit — Closing · Activity",
      `Delivery mode — ${deliveryMode}`,
      `Audit dates — ${auditDates}`,
      `Duration — ${fieldWithFallback(timeline.auditDuration, "audit duration", "duration", "mandays")}`,
      "## Agenda",
      "- 01 Project Detail",
      "- 02 Timeline",
      "- 03 Assessment Methods",
      "- 04 Code of Conduct",
      "- 05 Summary of Finding",
      "## 01 Project Detail",
      "Overview — Information technology is essential for business operations, and any disruption can impact the business, investors, and stakeholders. Senior management must ensure IT integration aligns with organizational goals, under board supervision, to achieve objectives, manage risks, and comply with corporate governance.",
      "Context — It is crucial to assess information security readiness against international standards to meet legal and organizational expectations and ensure effective planning.",
      "RISK — There is effective risk management in accordance with good corporate governance practices, ensuring information security risks are identified, evaluated and treated in a structured manner.",
      `OBJECTIVE — The business can achieve its goals as planned with the appropriate use of resources, supporting baseline alignment with ${stdName} expectations.`,
      "CONTROL — Establish measures to oversee the performance of information security responsibilities across departments in the organization, in line with the information security policy.",
      "## Internal Audit Objectives",
      `Subtitle — Three guiding objectives shape this assessment — establishing scope, building context, and producing actionable readiness recommendations for ${stdName} certification.`,
      "01. Internal Audit Activities — Conduct Internal Audit activities according to the ISMS project plan and identify any non-conformities in the Information Security Management System (ISMS).",
      "02. Understanding Context — Ensure the audit team understands the organization's context, mechanisms for obtaining international certification, information assets, and the key components critical to ISMS effectiveness.",
      `03. Assessing Readiness — Summarize and analyze the organization's readiness in managing according to the ${stdName} standard, informing continuous improvement of the certification project.`,
      "## Scope",
      `01 Certification Cycle — Initial ${stdName} certification cycle for ${company}.`,
      `02 Departments — ${deptList.length ? `${deptList.length} Departments (${departments})` : (ctx?.departmentList?.length ? `${ctx.departmentList.length} Departments (${ctx.departments})` : (ctx?.departments || pending))}`,
      `03 Primary Storage — ${fieldWithFallback(ctx?.primaryStorage, "primary storage", "information assets", "it systems")}`,
      `04 3rd Parties — ${fieldWithFallback(ctx?.thirdParties, "3rd parties", "third parties", "cloud / saas", "suppliers")}`,
      `Site Address — ${fieldWithFallback(ctx?.siteAddress, "site address", "audit locations", "audit location", "assessment location", "locations")}`,
      `Region — ${fieldWithFallback(ctx?.country, "region", "country")}`,
      `Engagement Type — ${deliveryMode}`,
      "## 02 Timeline",
      `01 Audit Plan — ${fieldWithFallback(timeline.auditPlanDate, "audit plan date", "planning date")} — Initial Preparation Audit Planning · Scope Confirmation · Communication Audit Plan`,
      `02 Audit Activity — ${auditDates} — Interviews · system reviews · evidence walkthroughs${(deptList.length || ctx?.departmentList?.length) ? ` across ${deptList.length || ctx.departmentList.length} departments` : ""}.`,
      `03 Audit Closing Meeting — ${reportDate} — YOU ARE HERE — Findings Presentation · Q&A with Management · Closing Remarks`,
      `04 Audit Report — ${fieldWithFallback(timeline.auditReportDate, "audit report date", "report issue date")} — Review Audit Issue.`,
      "## 03 Assessment Methods",
      "Subtitle — The audit team applies a structured methodology combining multiple evidence-gathering techniques. Five methods are used to triangulate findings and validate conformity against the standard.",
      "01. Document Reviews — Examine policies, procedures, and records to confirm they exist, are approved, and reflect current practice.",
      "02. Interviews — Speak with relevant staff using open and closed questions to understand how controls operate day to day.",
      "03. Observations — Observe activities and work areas directly to verify that stated procedures are actually being followed.",
      "04. Sampling — Select representative samples of records or transactions to test consistency and control effectiveness.",
      "05. Compliance Verification — Cross-check evidence gathered against the standard's requirements to confirm conformity and close gaps.",
      "## 04 Code of Conduct",
      `Subtitle — Eight principles the assessor team commits to throughout this engagement with ${company}.`,
      "01 Confidentiality — All information shared during the assessment is treated as confidential and restricted to authorised assessor team members.",
      "02 Integrity — Findings are reported truthfully and accurately, free from bias or external influence.",
      "03 Objectivity — Evidence-based conclusions only — observations are documented with reproducible references.",
      `04 Independence — Work independently, free from external influence or conflicts of interest with ${company}.`,
      "05 Professional Conduct — Respectful, courteous, and constructive engagement with all interviewees and stakeholders.",
      "06 Competence & Due Care — Maintain professional knowledge and diligently perform duties to assessor standards.",
      "07 Quality of Work — Ensure high-quality work and accurate reporting throughout the engagement lifecycle.",
      "08 Accountability — Take responsibility for decisions and actions taken during the assessment process.",
      "## Assessment Criteria",
      `Subtitle — Four classifications used to express the result of the assessment against ${stdName} requirements.`,
      [
        "| CLASSIFICATION | DESCRIPTION | Time to Respond | Time to Closed |",
        "| --- | --- | --- | --- |",
        `| CONFORMITY | Full compliance with the requirements of the applicable international standard. Documented evidence demonstrates that the control is implemented, operating as intended, and aligned with organizational policy and ${stdName} expectations. | N/A | N/A |`,
        "| OFI | Opportunity for Improvement (OFI): An OFI is simply an \"opportunity\" to improve the business system. It is not necessarily an item that will lead to a future non-conformance if not addressed. OFI's in some cases come from an auditor's experience in the organization. | Optional | Optional |",
        "| Minor NC | Nonconformity (Minor NC): Non-fulfillment of a requirements. A minor discrepancy or deviation that does not immediately impact ISMS effectiveness. | 15 days (CAR. Mandate) | 90 days |",
        "| Major NC | Nonconformity (Major NC): Non-fulfillment of a requirements. A significant failure in the ISMS that could impact security or compliance. | 15 days (CAR. Mandate) | 30 days |"
      ].join("\n"),
      "## 05 Summary of Findings",
      "Requirement — In this case we are using the standard as the criteria, and the requirement is what the clause states.",
      `Discrepancy — ${discrepancySummary}`,
      `Evidence — Audit Checklist revision ${revision} (${controls.size} controls) and interview records.`,
      "Deliverables — Audit Plan | Audit Checklist (Audit Note) | Internal Audit Report | Presentation Opening & Closing Internal Audit",
      ...(run ? [
        `- Conformity (C) — ${counts.comply}`,
        `- OFI — ${counts.ofi}`,
        `- Minor NC — ${counts.nc_minor}`,
        `- Major NC — ${counts.nc_major}`,
        `- Needs Review — ${counts.needs_review}`,
        `- Unassessed — ${unresolved.length - counts.needs_review}`,
        ...(unresolved.length ? [`Controls awaiting review — ${unresolved.join(", ")}`] : [])
      ] : ["Run Assess notes on the current Checklist revision to populate findings."]),
      "## Clauses and Annex",
      [
        "| KEY REQUIREMENTS | CRITERIA | Audit Findings |",
        "| --- | --- | --- |",
        ...tableRows
      ].join("\n"),
      "## Conclusion",
      "Summary 1 — Based on the assessment of applicable requirements and information security controls, all identified findings should be carefully considered and appropriately addressed to support the continual improvement of the organization's Information Security Management System (ISMS).",
      unresolved.length ? `Summary 2 — ${unresolved.length} controls need review. The assessment is incomplete.` :
        "Summary 2 — Confirm the recorded findings with the responsible teams before issuing the report.",
      "Recommended Outcome — Assign owners and due dates for confirmed findings and verify corrective actions.",
      `Next Step — Please help to respond Corrective Action Request (CAR) by ${fieldWithFallback(timeline.carDueDate, "CAR due date", "corrective action due date", "CAR response due")}`,
      `Prepared By — ${ctx?.preparedBy || "E-CQURITY (Thailand) Co., Ltd."}`,
      `Prepared Date — ${reportDate}`,
      "## Thank You",
      "Closing — End of Closing Meeting — Thank You"
    ].join("\n\n")
  };
}
