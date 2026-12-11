import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { exportPlanningProjectDocument } from "../server/documents.js";

test("kickoff presentation uses saved scope and assigned team", async () => {
  const output = await exportPlanningProjectDocument("kickoff", {
    project: { id: "DEMO-1", name: "Demo Project", client: "Demo Customer", project_code: "DEMO-1" },
    plan: {
      manload_customer_name: "Demo Customer",
      manload_project_code: "DEMO-1",
      manload_service_name: "ISO/IEC 27001:2022 Implement and Certification",
      onsite_scope: "Review an example process"
    },
    brief: { project_scope: "Review an example process" },
    team: [{ id: 1, display_name: "Demo Member", role_title: "Project Manager" }],
    sections: [{ id: 1, section_name: "Phase 1: Gap Assessment", duration_days: 5 }],
    phases: [
      {
        id: 10,
        section_id: 1,
        phase_code: "A1",
        phase_name: "Gap Assessment",
        start_date: "2026-12-09",
        end_date: "2026-12-11",
        mandays: 2,
        member_allocations: JSON.stringify({
          onsiteSheet: { "1": { offsiteDays: 1, onsiteDays: 1 } }
        })
      }
    ]
  });
  assert.equal(output.extension, "pptx");
  const zip = await JSZip.loadAsync(output.buffer);
  const slides = await Promise.all(
    Object.values(zip.files)
      .filter(file => /^ppt\/slides\/slide\d+\.xml$/.test(file.name))
      .map(file => file.async("string"))
  );
  assert.match(slides.join(""), /Review an example process/);
  assert.match(slides.join(""), /Demo Member/);
});

test("proposal export generates valid docx with project metadata and scope", async () => {
  const output = await exportPlanningProjectDocument("proposal", {
    project: { id: "DEMO-2", name: "ISO 27001 Advisory", client: "Example Corp", project_code: "DEMO-2" },
    plan: {
      manload_customer_name: "Example Corp",
      manload_project_code: "DEMO-2",
      manload_project_name: "ISO 27001 Advisory",
      manload_service_name: "ISO/IEC 27001:2022 Implement and Certification",
      onsite_scope: "Assess corporate IT operations and cloud infrastructure",
      proposal_revision: "1.0",
      prepared_by: "Lead Consultant",
      deliverables: "ISMS Policy Pack"
    },
    brief: { project_scope: "Assess corporate IT operations and cloud infrastructure" },
    team: [{ id: 1, display_name: "Somchai", role_title: "Project Manager" }],
    sections: [{ id: 1, section_name: "Phase 1: Initiation", duration_days: 5 }],
    phases: [
      {
        id: 1,
        section_id: 1,
        phase_code: "A1",
        phase_name: "Kick off meeting",
        start_date: "2026-12-09",
        end_date: "2026-12-10",
        mandays: 2,
        member_allocations: JSON.stringify({
          onsiteSheet: { "1": { offsiteDays: 1, onsiteDays: 1 } }
        })
      }
    ]
  });
  assert.equal(output.extension, "docx");
  const zip = await JSZip.loadAsync(output.buffer);
  const docXml = await zip.file("word/document.xml")?.async("string");
  assert.ok(docXml, "word/document.xml should exist");
  assert.match(docXml, /Example Corp/);
  assert.match(docXml, /Assess corporate IT operations and cloud infrastructure/);
});

test("manload export generates valid xlsx from template with team and allocations", async () => {
  const memberId = 101;
  const output = await exportPlanningProjectDocument("manload", {
    project: { id: "DEMO-3", name: "Manload Demo", client: "Acme Co." },
    plan: {
      manload_customer_name: "Acme Co.",
      manload_project_code: "DEMO-3",
      manload_project_name: "Manload Demo",
      manload_service_name: "ISO/IEC 27001:2022 Implement and Certification",
      onsite_manload_date: "2026-12-09",
      onsite_scope: "HQ Server Room",
      security_consultant: "Alice",
      proposal_revision: "1.0",
      prepared_by: "Alice"
    },
    brief: {},
    team: [{ id: memberId, display_name: "Alice", role_title: "Project Manager" }],
    sections: [{ id: 1, section_name: "Phase 1: Assessment", duration_days: 5 }],
    phases: [
      {
        id: 10,
        section_id: 1,
        phase_code: "P1",
        phase_name: "Gap Assessment",
        payment_terms: "30%",
        mandays: 2,
        member_allocations: JSON.stringify({
          onsiteSheet: { [String(memberId)]: { offsiteDays: 1, onsiteDays: 1 } }
        })
      }
    ]
  });
  assert.equal(output.extension, "xlsx");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(output.buffer);
  const sheet = workbook.getWorksheet("Manload Plan & Tracking");
  assert.ok(sheet, "Manload Plan & Tracking worksheet should exist");
  assert.equal(sheet.getCell("C2").value, "Acme Co.");
  assert.equal(sheet.getCell("C3").value, "DEMO-3");
});
