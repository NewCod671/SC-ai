import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureDossierSchema } from "../server/dossier/schema.js";
import { getProjectDossier, patchProjectDossier } from "../server/dossier/service.js";
import { auditPlanDetails } from "../server/audit-plan-template.js";

function createDossierDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT NOT NULL);
    CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, client TEXT NOT NULL DEFAULT '', stage TEXT NOT NULL DEFAULT '');
    CREATE TABLE project_documents(id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL);
    INSERT INTO users VALUES(1,'synthetic-user');
    INSERT INTO projects VALUES('D-1','Dossier Test','Legacy client label','Manload'),('D-2','Other Project','Other label','Proposal');
  `);
  ensureDossierSchema(db);
  return db;
}

test("project dossier keeps legacy client labels separate from verified legal-entity fields", () => {
  const db = createDossierDb();
  const dossier = getProjectDossier(db, "D-1");
  assert.equal(dossier.project.legacyClientLabel, "Legacy client label");
  assert.equal(dossier.client.legal_name, "");
  assert.equal(dossier.engagement.project_code, "");
  assert.deepEqual(dossier.provenance, {});
  db.close();
});

test("patch stores canonical client and engagement values with entered provenance", () => {
  const db = createDossierDb();
  const dossier = patchProjectDossier(db, {
    projectId: "D-1",
    actorUserId: 1,
    fields: {
      "client.legal_name": "Example Registered Co., Ltd.",
      "client.contracting_party": "Example Registered Co., Ltd.",
      "client.end_user": "Example Operations Ltd.",
      "client.country": "Thailand",
      "engagement.project_code": "SC202611-01-EXAMPLE",
      "engagement.standards": ["ISO/IEC 27001:2022"],
      "engagement.certification_type": "first",
      "engagement.delivery_mode": "hybrid",
      "engagement.departments": ["IT", "HR"],
      "engagement.headcount": 250,
      "engagement.primary_storage": "AWS cloud",
    },
  });
  assert.equal(dossier.client.legal_name, "Example Registered Co., Ltd.");
  assert.equal(dossier.client.end_user, "Example Operations Ltd.");
  assert.equal(dossier.engagement.project_code, "SC202611-01-EXAMPLE");
  assert.deepEqual(dossier.engagement.standards, ["ISO/IEC 27001:2022"]);
  assert.deepEqual(dossier.engagement.departments, ["IT", "HR"]);
  assert.equal(dossier.engagement.headcount, 250);
  assert.equal(dossier.provenance["client.legal_name"].status, "entered");
  assert.equal(dossier.provenance["client.legal_name"].sourceType, "user");
  assert.equal(dossier.provenance["client.legal_name"].actorUserId, 1);
  assert.equal(dossier.project.legacyClientLabel, "Legacy client label");
  db.close();
});

test("patch rejects unknown paths and invalid types without partial writes", () => {
  const db = createDossierDb();
  assert.throws(() => patchProjectDossier(db, {
    projectId: "D-1", actorUserId: 1,
    fields: { "engagement.delivery_mode": "remote", "client.legal_name": "Should not save" },
  }), /invalid_field_value/);
  assert.throws(() => patchProjectDossier(db, {
    projectId: "D-1", actorUserId: 1,
    fields: { "client.salary": "secret" },
  }), /field_not_editable/);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM clients").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM engagements").get().count, 0);
  db.close();
});

test("dossier patch enforces date, list and integer validation and remains project-scoped", () => {
  const db = createDossierDb();
  assert.throws(() => patchProjectDossier(db, { projectId: "D-1", actorUserId: 1, fields: { "engagement.start_date": "2026-02-31" } }), /invalid_field_value/);
  assert.throws(() => patchProjectDossier(db, { projectId: "D-1", actorUserId: 1, fields: { "engagement.departments": "IT, HR" } }), /invalid_field_value/);
  assert.throws(() => patchProjectDossier(db, { projectId: "D-1", actorUserId: 1, fields: { "engagement.headcount": -1 } }), /invalid_field_value/);
  assert.throws(() => patchProjectDossier(db, { projectId: "missing", actorUserId: 1, fields: { "client.legal_name": "No project" } }), /project_not_found/);
  assert.equal(getProjectDossier(db, "D-2").client.legal_name, "");
  db.close();
});

test("Audit Plan uses the saved project address and named departments", () => {
  const db = createDossierDb();
  try {
    patchProjectDossier(db, {
      projectId: "D-1",
      actorUserId: 1,
      fields: {
        "client.registered_address": "100 Example Road",
        "engagement.departments": ["IT Operations", "Human Resources"],
      },
    });
    const details = auditPlanDetails(getProjectDossier(db, "D-1"));
    assert.equal(details.address, "100 Example Road");
    assert.deepEqual(details.departments, ["IT Operations", "Human Resources"]);
    assert.deepEqual(auditPlanDetails(getProjectDossier(db, "D-2")).departments, []);
  } finally {
    db.close();
  }
});
