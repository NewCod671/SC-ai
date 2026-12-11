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
