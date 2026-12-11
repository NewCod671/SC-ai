import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ensureDossierSchema } from "../server/dossier/schema.js";

function createExistingShapeDb() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY, username TEXT NOT NULL);
    CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE project_documents(id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL);
    INSERT INTO users VALUES(1,'synthetic-admin');
    INSERT INTO projects VALUES('SYN-P1','Existing Synthetic Project');
    INSERT INTO project_documents VALUES(10,'SYN-P1','Existing source document');
  `);
  return db;
}

test("dossier schema migration is additive, idempotent and preserves existing workflow rows", () => {
  const db = createExistingShapeDb();
  const first = ensureDossierSchema(db);
  const second = ensureDossierSchema(db);
  assert.deepEqual(first, { version: 1 });
  assert.deepEqual(second, { version: 1 });
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM dossier_schema_migrations").get().count, 1);
  assert.deepEqual({ ...db.prepare("SELECT id,name FROM projects").get() }, { id: "SYN-P1", name: "Existing Synthetic Project" });
  assert.deepEqual({ ...db.prepare("SELECT id,project_id,title FROM project_documents").get() }, { id: 10, project_id: "SYN-P1", title: "Existing source document" });
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
  for (const name of ["clients","engagements","people","field_provenance","doc_dependencies","lint_results"]) assert.ok(tables.has(name), `missing ${name}`);
  db.close();
});

test("engagement, provenance, dependencies and lint records cascade with their project", () => {
  const db = createExistingShapeDb();
  ensureDossierSchema(db);
  const client = db.prepare("INSERT INTO clients(legal_name,country) VALUES('Synthetic Co','Thailand')").run();
  db.prepare("INSERT INTO engagements(project_id,client_id,project_code,standards_json) VALUES('SYN-P1',?,'SYN-001','[\"ISO/IEC 27001:2022\"]')").run(Number(client.lastInsertRowid));
  db.prepare("INSERT INTO field_provenance(project_id,entity_type,entity_id,field_path,status,source_type,quote,confidence) VALUES('SYN-P1','engagement','SYN-P1','service.standard','suggested','import','ISO/IEC 27001:2022',0.95)").run();
  db.prepare("INSERT INTO doc_dependencies(project_id,document_id,field_path,field_hash) VALUES('SYN-P1',10,'client.legal_name','hash-1')").run();
  db.prepare("INSERT INTO lint_results(project_id,rule_id,severity,message) VALUES('SYN-P1','L-01','medium','Synthetic mismatch')").run();
  db.prepare("DELETE FROM projects WHERE id='SYN-P1'").run();
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM engagements").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM field_provenance").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM doc_dependencies").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM lint_results").get().count, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM clients").get().count, 1);
  db.close();
});

test("people directory schema defaults to pending consent and excludes high-risk HR fields", () => {
  const db = createExistingShapeDb();
  ensureDossierSchema(db);
  db.prepare("INSERT INTO people(display_name,title,level) VALUES('Synthetic Consultant','Security Consultant','L2')").run();
  const person = db.prepare("SELECT display_name,consent_status,consent_confirmed_at,retention_until FROM people").get();
  assert.deepEqual({ ...person }, { display_name: "Synthetic Consultant", consent_status: "pending", consent_confirmed_at: null, retention_until: null });
  const columns = new Set(db.prepare("PRAGMA table_info(people)").all().map(column => column.name));
  for (const forbidden of ["national_id","salary","date_of_birth","phone","email","cv_path","photo_path"]) assert.ok(!columns.has(forbidden), `unexpected sensitive field ${forbidden}`);
  assert.throws(() => db.prepare("INSERT INTO people(display_name,consent_status) VALUES('Invalid','confirmed')").run(), /CHECK constraint failed/);
  db.close();
});

test("document dependencies cannot link a source from another project", () => {
  const db = createExistingShapeDb();
  db.prepare("INSERT INTO projects VALUES('SYN-P2','Other Project')").run();
  db.prepare("INSERT INTO project_documents VALUES(20,'SYN-P2','Other project source')").run();
  ensureDossierSchema(db);
  assert.throws(() => db.prepare("INSERT INTO doc_dependencies(project_id,document_id,field_path,field_hash) VALUES('SYN-P1',20,'client.legal_name','hash')").run(), /document_project_mismatch/);
  db.close();
});

test("dossier schema enforces provenance status, source type and confidence bounds", () => {
  const db = createExistingShapeDb();
  ensureDossierSchema(db);
  assert.throws(() => db.prepare("INSERT INTO field_provenance(project_id,entity_type,field_path,status,source_type,confidence) VALUES('SYN-P1','project','name','unknown','user',0.5)").run(), /CHECK constraint failed/);
  assert.throws(() => db.prepare("INSERT INTO field_provenance(project_id,entity_type,field_path,status,source_type,confidence) VALUES('SYN-P1','project','name','suggested','ai',1.5)").run(), /CHECK constraint failed/);
  db.close();
});
