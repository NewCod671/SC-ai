import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { exportMarkdownProjectDocument } from "../server/documents.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("High bug fixes: audit status reset, RBAC parity, custom role access, project delete cleanup, and planning scope gate", { timeout: 30000 }, async (t) => {
  const data = await mkdtemp(path.join(os.tmpdir(), "sc-high-fixes-"));
  const complianceCalls = [];
  const upstream = http.createServer(async (req, res) => {
    complianceCalls.push({ method: req.method, url: req.url });
    res.setHeader("Content-Type", "application/json");
    if (req.method === "POST" && req.url === "/api/assessments") {
      res.statusCode = 201;
      res.end(JSON.stringify({ id: "assess-del-1", current_version: 1 }));
    } else if (req.method === "GET" && req.url === "/api/assessments/assess-del-1") {
      res.end(JSON.stringify({
        id: "assess-del-1",
        standard_name: "ISO/IEC 27001",
        current_version: 1,
        processing_mode: "codex",
        controls: [{ id: "A.5.1", department: "IT", requirement: "Policies for info sec" }],
        answers: { "A.5.1": { text: "Draft policy found" } },
      }));
    } else if (req.method === "GET" && req.url === "/api/assessments/assess-del-1/runs") {
      res.end(JSON.stringify([{
        id: "run-1",
        revision: 1,
        stale: false,
        processing_mode: "codex",
        status: "completed",
        results: [{ control_id: "A.5.1", rationale: "Missing approval", recommendation: "Approve policy", audit: { category: "nc_minor", requirement_gap: "Missing sign-off", reason: "Policy unapproved" } }],
      }]));
    } else if (req.method === "DELETE" && req.url === "/api/assessments/assess-del-1") {
      res.end(JSON.stringify({ ok: true }));
    } else {
      res.statusCode = 404;
      res.end("{}");
    }
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));

  const port = await unusedPort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: "production",
      SC_WEB_HOST: "127.0.0.1",
      PORT: String(port),
      SC_DATA_DIR: data,
      COMPLIANCE_API_URL: `http://127.0.0.1:${upstream.address().port}`,
      COMPLIANCE_API_KEY: "test-key",
      SC_EXPERIMENTAL_ADMIN_USERNAME: "adminuser",
      SC_EXPERIMENTAL_ADMIN_PASSWORD: "Admin-pass-123!",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let startupLog = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      startupLog = (startupLog + chunk).slice(-4000);
    });
  }
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => child.once("exit", resolve));
    }
    await new Promise((resolve) => upstream.close(resolve));
    await rm(data, { recursive: true, force: true });
  });

  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error(`Server exited early: ${startupLog}`);
    try {
      if ((await fetch(`${base}/api/health`)).ok) {
        ready = true;
        break;
      }
    } catch {}
    await sleep(100);
  }
  assert.ok(ready, `Server did not become ready: ${startupLog}`);

  const loginAs = async (username, password) => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(res.status, 200);
    return res.headers.get("set-cookie").split(";")[0];
  };
  const api = async (cookie, method, url, body) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        Cookie: cookie,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, body: json };
  };

  const adminCookie = await loginAs("adminuser", "Admin-pass-123!");

  // 1. Create a project with a DOCX TOR file
  const fakeDocxBase64 = Buffer.from("PK\x03\x04dummy").toString("base64");
  const { status: projStatus, body: projBody } = await api(adminCookie, "POST", "/api/projects", {
    customerName: "Acme Corp",
    projectCode: "HBF-001",
    serviceName: "ISO/IEC 27001:2022 Implement and Certification",
    organizationType: "private",
    scopeOfWork: "Core IT and Cloud systems",
  });
  assert.equal(projStatus, 201);
  const projectId = projBody.project.id;

  // A single exported sheet must not double the allocations when imported.
  const pathForPlan="/api/planning/projects/"+projectId;
  const {exportPlanningProjectDocument}=await import("../server/documents.js");
  const {buffer}=await exportPlanningProjectDocument("manload",{
    project:projBody.project,plan:{manload_customer_name:"Acme Corp",manload_project_code:"HBF-001",manload_project_name:"Fixture",manload_service_name:projBody.project.service_name},
    sections:[{id:1,section_name:"QA phase",duration_days:5}],
    team:[{id:1,position:0,display_name:"QA Person",role_title:"QA Role Level 1"}],
    phases:[{section_id:1,phase_code:"A1",phase_name:"QA check",duration_days:2,member_allocations:JSON.stringify({onsiteSheet:{1:{onsiteDays:1,offsiteDays:0.5}}})}]
  });
  const {default:Excel}=await import("exceljs");
  const wb=new Excel.Workbook();await wb.xlsx.load(buffer);
  wb.worksheets[0].name="Custom delivery worksheet";
  wb.addWorksheet("Cover");
  const preview=await api(adminCookie,"POST",pathForPlan+"/manload/import-preview",{base64:Buffer.from(await wb.xlsx.writeBuffer()).toString("base64")});
  assert.equal(preview.status,200,preview.body.error);
  const applied=await api(adminCookie,"POST",pathForPlan+"/manload/import-apply",{token:preview.body.token});
  assert.equal(applied.status,200,applied.body.error);
  assert.equal(applied.body.planning.phases[0].mandays,1.5);
  assert.equal(applied.body.planning.phases[0].duration_days,2);
  const person=await api(adminCookie,"POST","/api/team-profiles",{displayName:"QA Person",title:"QA Role",level:"1",responsibilities:"Review evidence"});
  assert.equal(person.status,201,person.body.error);
  assert.equal(person.body.profile.responsibilities,"Review evidence");
  const timeline=await api(adminCookie,"PUT",pathForPlan+"/timeline",{tasks:[{id:applied.body.planning.phases[0].id,startDate:"2027-05-06",endDate:"2027-05-07"}]});
  assert.equal(timeline.status,200,timeline.body.error);
  const generated=await api(adminCookie,"POST",pathForPlan+"/documents",{documentType:"proposal"});
  assert.equal(generated.status,201,generated.body.error);
  const proposal=generated.body.document;
  const fields=JSON.parse(proposal.content_markdown).fields;
  assert.equal(fields.find(f=>f.id==="member-0")?.responsibilities,"Review evidence");
  const docPath="/api/planning/documents/"+proposal.id;
  assert.equal((await api(adminCookie,"PATCH",docPath,{reviewStatus:"Reviewed"})).status,200);
  const blocked=await api(adminCookie,"PATCH",docPath,{reviewStatus:"Issued"});
  assert.equal(blocked.status,409);
  assert.match(blocked.body.error,/Complete before issuing/);
  const surveillance=await api(adminCookie,"POST","/api/projects",{customerName:"QA",projectCode:"QA-SURV",organizationType:"private",serviceName:"ISO/IEC 27001:2022 Surveillance",scopeOfWork:"Surveillance audit"});
  assert.equal(surveillance.status,201,surveillance.body.error);
  const result=await api(adminCookie,"POST","/api/planning/projects/"+surveillance.body.project.id+"/manload/generate",{sowText:"Surveillance audit",confirmLocalAIProcessing:true});
  assert.equal(result.status,409,result.body.error);
  assert.match(result.body.error,/No approved surveillance/);
  // 2. Link a compliance assessment & generate a checklist-driven Audit Report
  assert.equal((await api(adminCookie, "POST", `/api/compliance/projects/${projectId}/assessment`, { standard_id: "std-1", context: {} })).status, 201);
  const { status: genStatus, body: genBody } = await api(adminCookie, "POST", `/api/audit/projects/${projectId}/documents`, { documentType: "audit_report" });
  assert.equal(genStatus, 201);
  const docId = genBody.document.id;

  // Mark Reviewed, then edit content -> must reset to Draft
  assert.equal((await api(adminCookie, "PATCH", `/api/audit/documents/${docId}`, { reviewStatus: "Reviewed" })).body.document.review_status, "Reviewed");
  const { status: editStatus, body: editBody } = await api(adminCookie, "PUT", `/api/audit/documents/${docId}`, { title: "Updated Report", contentMarkdown: "## Introduction\nRevised draft." });
  assert.equal(editStatus, 200);
  assert.equal(editBody.document.review_status, "Draft");
  assert.equal(editBody.document.reviewed_by, null);

  // 3. Checklist findings surface in draft-inputs for Close Meeting / CAR Form even without legacy audit_findings
  const { status: docListStatus, body: docListBody } = await api(adminCookie, "GET", `/api/project-documents/projects/${projectId}?category=close`);
  assert.equal(docListStatus, 200);
  assert.equal(docListBody.confirmedFindings.length, 1);
  assert.equal(docListBody.confirmedFindings[0].control_ref, "A.5.1");
  const { status: carStatus, body: carBody } = await api(adminCookie, "GET", `/api/project-documents/projects/${projectId}/draft-inputs/car_form?category=report&findingId=${encodeURIComponent(docListBody.confirmedFindings[0].id)}`);
  assert.equal(carStatus, 200);
  assert.equal(carBody.fields.controlReference, "A.5.1");

  // 4. Planning document generation is not blocked by legacy audit_project_briefs 409 gate when a plan exists
  assert.equal((await api(adminCookie, "PUT", `/api/planning/projects/${projectId}/plan`, {
    deliveryMode: "Onsite",
    plannedDurationDays: 30,
    onsiteScope: "Core IT scope",
    phases: [{ phaseCode: "P1", phaseName: "Kickoff", startDate: "2026-01-05", endDate: "2026-01-06", mandays: 1, onsiteDays: 1, offsiteDays: 0 }]
  })).status, 200);
  const { status: planDocStatus, body: planDocBody } = await api(adminCookie, "POST", `/api/planning/projects/${projectId}/documents`, { documentType: "kickoff", confirmAiProcessing: false });
  assert.equal(planDocStatus, 400); // Only AI consent 400 remains, NOT 409 "Confirm the Project Brief"

  // 5. RBAC: standard user with Team Profile + Dashboard individual access & custom role per-project access
  assert.equal((await api(adminCookie, "POST", "/api/users", { username: "std.user", password: "User-pass-123!", role: "user" })).status, 201);
  assert.equal((await api(adminCookie, "POST", "/api/admin/roles", { name: "External Reviewer", description: "Limited reviewer", permissions: ["page:Audit Report"] })).status, 201);
  assert.equal((await api(adminCookie, "POST", "/api/users", { username: "custom.rev", password: "User-pass-123!", role: "external-reviewer" })).status, 201);
  const { body: accessData } = await api(adminCookie, "GET", "/api/admin/access");
  const stdUser = accessData.users.find((u) => u.username === "std.user");
  const customUser = accessData.users.find((u) => u.username === "custom.rev");

  assert.equal((await api(adminCookie, "PUT", `/api/admin/users/${stdUser.id}/access`, { pages: ["Dashboard", "Team Profile"], projectIds: [projectId] })).status, 200);
  assert.equal((await api(adminCookie, "PUT", `/api/admin/users/${customUser.id}/access`, { pages: [], projectIds: [projectId] })).status, 200);

  const stdCookie = await loginAs("std.user", "User-pass-123!");
  assert.equal((await api(stdCookie, "GET", "/api/team-profiles")).status, 200);
  assert.equal((await api(stdCookie, "GET", "/api/projects")).status, 200);

  const customCookie = await loginAs("custom.rev", "User-pass-123!");
  const { status: customAuditStatus } = await api(customCookie, "GET", `/api/audit/projects/${projectId}`);
  assert.equal(customAuditStatus, 200);

  // 5b. IACLOSE vs Audit Report RBAC & scope separation
  assert.equal((await api(adminCookie, "POST", "/api/users", { username: "close.user", password: "User-pass-123!", role: "user" })).status, 201);
  const { body: accessData2 } = await api(adminCookie, "GET", "/api/admin/access");
  const closeUser = accessData2.users.find((u) => u.username === "close.user");
  assert.equal((await api(adminCookie, "PUT", `/api/admin/users/${closeUser.id}/access`, { pages: ["Close Meeting"], projectIds: [projectId] })).status, 200);
  const closeCookie = await loginAs("close.user", "User-pass-123!");

  // Close Meeting user can generate, list (scoped), edit, and export IACLOSE PPTX, but not Audit Report
  const { status: closeGenStatus, body: closeGenBody } = await api(closeCookie, "POST", `/api/audit/projects/${projectId}/documents`, { documentType: "iaclose" });
  assert.equal(closeGenStatus, 201);
  assert.equal(closeGenBody.document.model, "iaclose-template");
  const iacloseDocId = closeGenBody.document.id;

  const { status: closeListStatus, body: closeListBody } = await api(closeCookie, "GET", `/api/audit/projects/${projectId}?scope=iaclose`);
  assert.equal(closeListStatus, 200);
  assert.ok(closeListBody.documents.some((d) => d.id === iacloseDocId));
  assert.ok(closeListBody.documents.every((d) => d.model === "iaclose-template"));
  assert.equal(closeListBody.brief, null);
  assert.deepEqual(closeListBody.findings, []);

  const { status: closeEditStatus } = await api(closeCookie, "PUT", `/api/audit/documents/${iacloseDocId}`, { title: "Updated IACLOSE", contentMarkdown: "## Cover\nUpdated." });
  assert.equal(closeEditStatus, 200);
  const exportRes = await fetch(`${base}/api/audit/documents/${iacloseDocId}/export/pptx`, { headers: { Cookie: closeCookie } });
  assert.equal(exportRes.status, 200);
  assert.match(exportRes.headers.get("content-type") || "", /presentationml\.presentation/);

  assert.equal((await api(closeCookie, "POST", `/api/audit/projects/${projectId}/documents`, { documentType: "audit_report" })).status, 403);
  assert.equal((await api(closeCookie, "GET", `/api/audit/projects/${projectId}?scope=audit_report`)).status, 403);

  // Audit Report-only user sees audit_report only and is blocked from IACLOSE endpoints
  const { status: auditScopeStatus, body: auditScopeBody } = await api(customCookie, "GET", `/api/audit/projects/${projectId}?scope=audit_report`);
  assert.equal(auditScopeStatus, 200);
  assert.ok(auditScopeBody.documents.some((d) => d.id === docId));
  assert.ok(auditScopeBody.documents.every((d) => d.model !== "iaclose-template"));
  assert.equal((await api(customCookie, "GET", `/api/audit/projects/${projectId}?scope=iaclose`)).status, 403);
  assert.equal((await api(customCookie, "POST", `/api/audit/projects/${projectId}/documents`, { documentType: "iaclose" })).status, 403);
  assert.equal((await fetch(`${base}/api/audit/documents/${iacloseDocId}/export/pptx`, { headers: { Cookie: customCookie } })).status, 403);

  // 5c. CAR workbook generation, scope=car listing, and File 9 XLSX export
  const { status: carGenStatus, body: carGenBody } = await api(adminCookie, "POST", `/api/audit/projects/${projectId}/documents`, { documentType: "car_register", useAi: false });
  assert.equal(carGenStatus, 201);
  assert.equal(carGenBody.document.model, "car-template");
  const carDocId = carGenBody.document.id;
  const { status: carScopeStatus, body: carScopeBody } = await api(adminCookie, "GET", `/api/audit/projects/${projectId}?scope=car`);
  assert.equal(carScopeStatus, 200);
  assert.ok(carScopeBody.documents.some((d) => d.id === carDocId));
  const carXlsxRes = await fetch(`${base}/api/audit/documents/${carDocId}/export/xlsx`, { headers: { Cookie: adminCookie } });
  assert.equal(carXlsxRes.status, 200);
  assert.match(carXlsxRes.headers.get("content-type") || "", /spreadsheetml\.sheet/);

  // 6. Project deletion cleans up FastAPI linked assessment + stored files on disk
  // Create a PDF-like file via import route? Simpler: test DELETE triggers FastAPI DELETE /api/assessments/assess-del-1
  const { status: delStatus } = await api(adminCookie, "DELETE", `/api/projects/${projectId}`);
  assert.equal(delStatus, 200);
  assert.ok(complianceCalls.some((c) => c.method === "DELETE" && c.url === "/api/assessments/assess-del-1"));
  const docsDir = path.join(data, "project-documents");
  assert.deepEqual(await readdir(docsDir), []);
  void fakeDocxBase64;
});

test("exportMarkdownProjectDocument emits valid <w:ilvl w:val=\"0\"/> for bullet items", async () => {
  const out = await exportMarkdownProjectDocument(
    "## Findings\n- Finding item\n1. Action item\nNormal [TO BE CONFIRMED] text",
    "Internal Audit Report",
    { id: "P-1", name: "Demo" },
    "docx"
  );
  const zip = await JSZip.loadAsync(out.buffer);
  const xml = await zip.file("word/document.xml").async("string");
  assert.match(xml, /<w:ilvl w:val="0"\/>/);
  assert.doesNotMatch(xml, /<w:ilvl\/>/);
});
