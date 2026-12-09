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
  for (const document of documents) {
    for (const line of document.text.split(/\r?\n/)) {
      const field = line.replace(/^\s*(?:[-*]\s+)?/, "").replaceAll("**", "").match(/^(.+?)\s*[:—]\s*(.+)$/);
      if (!field || !labels.includes(field[1].trim().toLowerCase())) continue;
      const value = field[2].trim();
      if (value && !/^\[|^(?:TBD|TBC|N\/A)$/i.test(value)) return value;
    }
  }
  return "";
}

function checklistResults(assessment, runs) {
  const revision = assessment.current_version;
  const run = runs.findLast(item =>
    item.revision === revision && item.stale === false &&
    (item.processing_mode !== "codex" || ["completed", "completed_with_warnings"].includes(item.status))
  );
  const controls = new Map(assessment.controls.map(control => [control.id, control]));
  const results = new Map((run?.results || []).filter(row => controls.has(row.control_id)).map(row => [row.control_id, row]));
  const failed = new Set([...(run?.analysis_plan?.failed_control_ids || []), ...(run?.analysis_plan?.skipped_control_ids || [])]);
  const counts = Object.fromEntries(Object.keys(grades).map(key => [key, 0]));
  const findings = [];
  const unresolved = [];
  for (const [id, control] of controls) {
    const row = results.get(id);
    const category = failed.has(id) ? undefined : row?.audit?.category;
    if (!Object.hasOwn(grades, category)) {
      unresolved.push(`${id} (unassessed)`);
      continue;
    }
    counts[category]++;
    if (category === "needs_review") {
      unresolved.push(id);
      continue;
    }
    if (["nc_minor", "nc_major", "ofi"].includes(category)) {
      findings.push(
        `### ${id} — ${grades[category]}`,
        `Department — ${control.department || pending}`,
        `Audit finding — ${row.rationale?.trim() || row.audit?.reason || pending}`,
        ...(row.audit?.requirement_gap ? [`Requirement gap — ${row.audit.requirement_gap}`] : []),
        ...(row.recommendation ? [`Recommendation — ${row.recommendation}`] : [])
      );
    }
  }
  return { revision, run, controls, counts, findings, unresolved };
}

export function buildChecklistAuditReport(project, assessment, runs, documents = []) {
  const { revision, run, controls, counts, findings, unresolved } = checklistResults(assessment, runs);
  const context = assessment.context || {};
  const company = context.company || pending;
  const departments = Array.isArray(context.departments) ? context.departments.join(", ") : context.departments;
  const field = (...labels) => sourceField(documents, labels) || pending;
  const plan = documents.find(document => document.type === "audit_plan");
  const noteCount = [...controls.keys()].filter(id => assessment.answers?.[id]?.text?.trim()).length;
  return {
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
      `Assessment criteria — ${[assessment.standard_name, assessment.standard_version].filter(Boolean).join(" · ") || pending}`,
      `Source — Audit Checklist revision ${revision}, ${controls.size} controls, ${noteCount} with saved notes.`,
      ...documents.map(document => `Source document — ${document.title}`),
      `Assessment run — ${run?.id || pending}`,
      `Audit methods and activities performed — ${pending}`,
      "## 3 Audit analysis plan",
      `Audit team — ${context.auditor || field("audit team", "auditor", "lead auditor")}`,
      `Observer — ${context.observer || pending}`,
      `Departments — ${departments || pending}`,
      `Auditee names and roles — ${field("auditee", "auditees", "auditee names and roles")}`,
      `Assessment scope — ${context.scope || field("audit scope", "assessment scope", "project scope", "scope")}`,
      `Locations — ${field("audit location", "audit locations", "assessment location", "locations")}`,
      `Audit dates — ${field("audit date", "audit dates", "assessment dates")}`,
      `Audit Plan reference — ${plan?.title || pending}`,
      `Audit schedule and detailed agenda — ${field("audit schedule", "audit agenda", "assessment agenda")}`,
      "## 4 Audit findings",
      ...(findings.length ? findings : [run ? "No OFI or nonconformity findings are recorded in the current assessment run." : "Run Assess notes on the current Checklist revision to populate findings."]),
      "## 5 Summary",
      ...(run ? [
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

export function buildIAClose(project, assessment, runs, documents = []) {
  const { revision, run, controls, counts, unresolved, rows } = checklistFindingRows(assessment, runs);
  const context = assessment.context || {};
  const field = (...labels) => sourceField(documents, labels) || pending;
  const company = context.company || project.client || pending;
  const stdName = assessment.standard_name || "ISO/IEC 27001:2022";
  const criteria = [assessment.standard_name, assessment.standard_version].filter(Boolean).join(" · ") || pending;
  const deptList = Array.isArray(context.departments)
    ? context.departments.map(item => String(item).trim()).filter(Boolean)
    : String(context.departments || "").split(",").map(item => item.trim()).filter(Boolean);
  const departments = deptList.join(", ");
  const auditDates = field("audit dates", "audit date", "assessment dates");
  const reportDate = field("audit month", "closing date", "audit dates", "audit date");
  const deliveryMode = field("engagement type", "delivery mode");
  const tableRows = rows.length
    ? rows.map(row => `| ${row.key} | ${row.criteria} | ${row.finding} |`)
    : [`| No OFI or NC findings | — | ${run ? "No OFI or nonconformity findings are recorded in the current assessment run." : "Run Assess notes on the current Checklist revision to populate findings."} |`];
  const discrepancySummary = run
    ? (rows.length
      ? `${counts.nc_major} Major NC, ${counts.nc_minor} Minor NC, and ${counts.ofi} OFI identified across ${controls.size} controls.`
      : `0 Major NC, 0 Minor NC, and 0 OFI identified across ${controls.size} controls.`)
    : pending;
  return {
    title: `IACLOSE — ${project.name}`,
    content: [
      "## Cover",
      `Document code — ${project.id || pending}`,
      "Meeting — CLOSING · MEETING",
      "Title — Internal Audit",
      `Organization — ${company}`,
      `Standard — ${criteria}`,
      `Date — ${reportDate}`,
      "## Statement of Engagement",
      `Headline — The project involves hiring a consultant to conduct a Internal Audit by ECQ — summarizing the organization's readiness for ${stdName} certification.`,
      `Framework — ${stdName}`,
      "Framework detail — Information Security Management System standard (ISMS · Annex A · Clauses 4–10)",
      "Program — Internal Audit — Closing · Activity",
      `Delivery mode — ${deliveryMode}`,
      `Audit dates — ${auditDates}`,
      `Duration — ${field("audit duration", "duration", "mandays")}`,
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
      `02 Departments — ${deptList.length ? `${deptList.length} Departments (${departments})` : pending}`,
      `03 Primary Storage — ${field("primary storage", "information assets", "it systems")}`,
      `04 3rd Parties — ${field("3rd parties", "third parties", "cloud / saas", "suppliers")}`,
      `Site Address — ${field("site address", "audit locations", "audit location", "assessment location", "locations")}`,
      `Region — ${field("region", "country")}`,
      `Engagement Type — ${deliveryMode}`,
      "## 02 Timeline",
      `01 Audit Plan — ${field("audit plan date", "planning date")} — Initial Preparation Audit Planning · Scope Confirmation · Communication Audit Plan`,
      `02 Audit Activity — ${auditDates} — Interviews · system reviews · evidence walkthroughs${deptList.length ? ` across ${deptList.length} departments` : ""}.`,
      `03 Audit Closing Meeting — ${field("closing meeting date", "closing date", "audit dates")} — YOU ARE HERE — Findings Presentation · Q&A with Management · Closing Remarks`,
      `04 Audit Report — ${field("audit report date", "report issue date")} — Review Audit Issue.`,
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
        "| CONFORMITY | Full compliance with the requirements of the applicable international standard. Documented evidence demonstrates that the control is implemented, operating as intended, and aligned with organizational policy and ISO/IEC 27001:2022 expectations. | N/A | N/A |",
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
      `Summary 2 — The consulting team concludes that, provided the organization implements the recommended improvement actions and maintains the effectiveness and continuity of its ISMS, it will be capable of achieving the objectives of certification assessment in accordance with the international standard ${stdName} — and further enhancing the protection of information assets within the organization.`,
      "Recommended Outcome — Implement cybersecurity controls as planned; Use technology to drive processes instead of manual tracking",
      `Next Step — Please help to respond Corrective Action Request (CAR) by ${field("CAR due date", "corrective action due date", "CAR response due")}`,
      "Prepared By — E-CQURITY (Thailand) Co., Ltd.",
      `Prepared Date — ${reportDate}`,
      "## Thank You",
      "Closing — End of Closing Meeting — Thank You"
    ].join("\n\n")
  };
}
