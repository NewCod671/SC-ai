import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { buildCarWorkbookData, exportCarWorkbookTemplate, summarizeCarFindingsWithAI } from "../server/car-template.js";

test("buildCarWorkbookData splits Major, Minor, and OFI findings into ordered File 9 CAR sheets", () => {
  const project = { id: "SC202512-03-ECQSG", name: "Empyrion Digital ISMS", client: "Empyrion Digital" };
  const assessment = {
    current_version: 2,
    processing_mode: "codex",
    context: { company: "Empyrion Digital", departments: ["IT", "HR"] },
    controls: [
      { id: "A.5.16", requirement: "5.16 Identity management", department: "HR" },
      { id: "9.1", requirement: "9.1 Monitoring, measurement, analysis and evaluation", department: "ISMS Team" },
      { id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" },
      { id: "4.1", requirement: "4.1 Context", department: "Management" }
    ]
  };
  const runs = [{
    revision: 2,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [
      { control_id: "A.5.16", rationale: "Access review log could be automated.", audit: { category: "ofi" } },
      { control_id: "9.1", rationale: "Scoring methodology in ISMS-FM-02 is inconsistent across BCP risk assessments.", audit: { category: "nc_minor" } },
      { control_id: "A.5.9", rationale: "Asset inventory excludes cloud accounts and physical keys.", audit: { category: "nc_major" } },
      { control_id: "4.1", rationale: "Compliant.", audit: { category: "comply" } }
    ]
  }];

  const data = buildCarWorkbookData(project, assessment, runs, {
    team: [{ display_name: "Prame Srirungthum", role_title: "Lead Auditor", work_phone: "+66-82962-2353", work_email: "prame@example.com" }]
  });
  assert.equal(data.items.length, 3);
  assert.equal(data.items[0].sheetName, "CAR-IA001");
  assert.equal(data.items[0].classification, "NC-major");
  assert.equal(data.items[0].type, "Corrective Action");
  assert.equal(data.items[0].controlRef, "A.5.9");

  assert.equal(data.items[1].sheetName, "CAR-IA002");
  assert.equal(data.items[1].classification, "NC-minor");
  assert.equal(data.items[1].controlRef, "9.1");

  assert.equal(data.items[2].sheetName, "CAR-IA003");
  assert.equal(data.items[2].classification, "Opportunity For Improvement");
  assert.equal(data.items[2].type, "Improvement");
  assert.equal(data.items[2].controlRef, "A.5.16");
  assert.equal(data.meta.requestor, "Prame Srirungthum");
});

test("summarizeCarFindingsWithAI uses Colab AI JSON response and falls back cleanly on error", async () => {
  const items = [
    { controlRef: "9.1", clauseHeading: "Clause 9.1", classification: "NC-minor", rawFinding: "Long raw finding text about ISMS-FM-02.", description: "Fallback summary." }
  ];

  const ok = await summarizeCarFindingsWithAI(items, {
    chatFn: async () => ({
      model: "Qwen/Qwen3.5-9B",
      text: "```json\n{\"items\":[{\"index\":0,\"summary\":\"ISMS-FM-02 lacks consistent weighting across BCP risk assessments, which may produce inaccurate ISMS effectiveness scores.\"}]}\n```"
    })
  });
  assert.equal(ok.aiUsed, true);
  assert.equal(ok.aiModel, "Qwen/Qwen3.5-9B");
  assert.match(ok.items[0].description, /ISMS-FM-02 lacks consistent weighting/);

  const fail = await summarizeCarFindingsWithAI(items, {
    chatFn: async () => { throw new Error("Colab offline"); }
  });
  assert.equal(fail.aiUsed, false);
  assert.match(fail.aiWarning, /Colab offline/);
  assert.equal(fail.items[0].description, "Fallback summary.");
});

test("exportCarWorkbookTemplate exports File 9 multi-sheet Excel with 1 sheet per finding", async () => {
  const project = { id: "SC202512-03-ECQSG", name: "Empyrion Digital ISMS", client: "Empyrion Digital" };
  const payload = {
    version: 1,
    meta: {
      documentTitle: "Corrective Action Request Form",
      department: "ISMS Team, IT",
      documentCode: "ISMS-FM-25",
      revision: "1",
      issueDate: "2026-07-27",
      effectiveDate: "July 2026",
      nextReviewDate: "July 2027",
      classification: "Internal",
      requestor: "Prame Srirungthum",
      requestorSection: "ISMS Internal Audit",
      requestorTel: "+66-82962-2353",
      requestorEmail: "prame@example.com",
      preparedBy: "Prame Srirungthum",
      preparedDesignation: "Lead Auditor"
    },
    items: [
      {
        sheetName: "CAR-IA001",
        carNo: "IA001/2026",
        clauseHeading: "Clause 9.1 — Monitoring, measurement, analysis and evaluation",
        classification: "NC-minor",
        source: "Internal Audit",
        type: "Corrective Action",
        department: "ISMS Team",
        description: "Short AI summary for Clause 9.1.",
        rootCause: "Lack of standardized template.",
        correction: "Update ISMS-FM-02."
      },
      {
        sheetName: "CAR-IA002",
        carNo: "IA002/2026",
        clauseHeading: "Annex A 5.9 — Inventory of information assets",
        classification: "Opportunity For Improvement",
        source: "Internal Audit",
        type: "Improvement",
        department: "IT Team",
        description: "Short AI summary for Annex A 5.9."
      }
    ]
  };

  const buffer = await exportCarWorkbookTemplate(payload, project);
  assert.ok(Buffer.isBuffer(buffer) && buffer.length > 5000);

  const zip = await JSZip.loadAsync(buffer);
  const wbXml = await zip.file("xl/workbook.xml").async("string");
  assert.doesNotMatch(wbXml, /MmExcelLinker/);
  assert.match(wbXml, /CAR-IA001/);
  assert.match(wbXml, /CAR-IA002/);
  assert.doesNotMatch(wbXml, /CAR-IA003/);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(workbook.worksheets.map(s => s.name), ["Cover", "Revision History", "CAR-IA001", "CAR-IA002"]);

  const s1 = workbook.getWorksheet("CAR-IA001");
  assert.equal(s1.getCell("P3").value, "IA001/2026");
  assert.equal(s1.getCell("C11").value, "☑");
  assert.equal(s1.getCell("P11").value, "☑");
  assert.equal(s1.getCell("P12").value, "☐");
  assert.equal(s1.getCell("H18").value, "ISMS Team");
  assert.equal(s1.getCell("A22").value, "NC-minor");
  const a23 = s1.getCell("A23").value;
  const a23Text = a23?.richText ? a23.richText.map(r => r.text).join("") : String(a23);
  assert.match(a23Text, /Clause 9\.1/);
  assert.match(a23Text, /Short AI summary for Clause 9\.1\./);

  const s2 = workbook.getWorksheet("CAR-IA002");
  assert.equal(s2.getCell("P11").value, "☐");
  assert.equal(s2.getCell("P12").value, "☑");
  assert.equal(s2.getCell("A22").value, "Opportunity For Improvement");
});

test("buildCarWorkbookData inherits dossier departments, timeline dates, prepared_by, and interviewees", () => {
  const project = { id: "SC2026-99", name: "Acme ISMS", client: "Acme Corp" };
  const assessment = {
    current_version: 1,
    processing_mode: "codex",
    context: {},
    controls: [{ id: "A.5.9", requirement: "5.9 Inventory of information assets", department: "IT" }]
  };
  const runs = [{
    revision: 1,
    stale: false,
    processing_mode: "codex",
    status: "completed",
    results: [{ control_id: "A.5.9", rationale: "Asset inventory incomplete.", audit: { category: "nc_minor" } }]
  }];

  const data = buildCarWorkbookData(project, assessment, runs, {
    plan: { prepared_by: "Niran Planner", proposal_revision: "3" },
    team: [{ display_name: "Alice", role_title: "Lead Auditor" }],
    dossier: { engagement: { departments: ["IT", "Legal"] } },
    timeline: { closingMeetingDate: "2026-06-15 to 2026-06-16", carDueDate: "2026-07-05" },
    interviewees: [{ control_ref: "A.5.9", interviewee_name: "K. Somchai" }]
  });

  assert.equal(data.meta.department, "IT, Legal");
  assert.equal(data.meta.issueDate, "2026-06-15");
  assert.equal(data.meta.effectiveDate, "June 2026");
  assert.equal(data.meta.nextReviewDate, "June 2027");
  assert.equal(data.meta.revision, "3");
  assert.equal(data.meta.preparedBy, "Niran Planner");
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].correctionOwner, "K. Somchai");
  assert.equal(data.items[0].caOwner, "K. Somchai");
  assert.equal(data.items[0].caDueDate, "2026-07-05");
});
