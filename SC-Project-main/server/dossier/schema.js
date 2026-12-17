const DOSSIER_SCHEMA_VERSION = 1;

export function ensureDossierSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dossier_schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      legal_name TEXT NOT NULL DEFAULT '',
      trading_name TEXT NOT NULL DEFAULT '',
      contracting_party TEXT NOT NULL DEFAULT '',
      end_user TEXT NOT NULL DEFAULT '',
      registered_address TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS clients_legal_name_idx ON clients(legal_name);

    CREATE TABLE IF NOT EXISTS engagements (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      project_code TEXT NOT NULL DEFAULT '',
      standards_json TEXT NOT NULL DEFAULT '[]',
      certification_type TEXT CHECK(certification_type IS NULL OR certification_type IN ('first','surveillance','recert')),
      service_type TEXT NOT NULL DEFAULT '',
      start_date TEXT,
      target_date TEXT,
      delivery_mode TEXT CHECK(delivery_mode IS NULL OR delivery_mode IN ('onsite','offsite','hybrid')),
      comms_language TEXT NOT NULL DEFAULT '',
      doc_language TEXT NOT NULL DEFAULT '',
      sites_json TEXT NOT NULL DEFAULT '[]',
      departments_json TEXT NOT NULL DEFAULT '[]',
      headcount INTEGER CHECK(headcount IS NULL OR headcount >= 0),
      primary_storage TEXT NOT NULL DEFAULT '',
      third_parties_json TEXT NOT NULL DEFAULT '[]',
      exclusions_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS engagements_client_idx ON engagements(client_id);

    CREATE TABLE IF NOT EXISTS people (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      display_name TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT '',
      languages_json TEXT NOT NULL DEFAULT '[]',
      skills_json TEXT NOT NULL DEFAULT '[]',
      certifications_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      consent_status TEXT NOT NULL DEFAULT 'pending' CHECK(consent_status IN ('pending','confirmed','withdrawn')),
      consent_confirmed_at TEXT,
      retention_until TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK(consent_status <> 'confirmed' OR consent_confirmed_at IS NOT NULL)
    );
    CREATE INDEX IF NOT EXISTS people_active_idx ON people(active,display_name);

    CREATE TABLE IF NOT EXISTS field_provenance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      field_path TEXT NOT NULL,
      value_json TEXT,
      value_hash TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('empty','suggested','entered','confirmed')),
      source_type TEXT NOT NULL CHECK(source_type IN ('user','import','ai','rule')),
      source_ref TEXT NOT NULL DEFAULT '',
      quote TEXT NOT NULL DEFAULT '',
      confidence REAL CHECK(confidence IS NULL OR confidence BETWEEN 0 AND 1),
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS field_provenance_project_field_idx ON field_provenance(project_id,entity_type,entity_id,field_path,created_at DESC);

    CREATE TABLE IF NOT EXISTS doc_dependencies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      document_id INTEGER NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
      field_path TEXT NOT NULL,
      field_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(document_id,field_path)
    );
    CREATE INDEX IF NOT EXISTS doc_dependencies_project_idx ON doc_dependencies(project_id,document_id);
    CREATE TRIGGER IF NOT EXISTS doc_dependencies_project_match_insert
    BEFORE INSERT ON doc_dependencies
    WHEN NOT EXISTS (SELECT 1 FROM project_documents WHERE id=NEW.document_id AND project_id=NEW.project_id)
    BEGIN SELECT RAISE(ABORT,'document_project_mismatch'); END;
    CREATE TRIGGER IF NOT EXISTS doc_dependencies_project_match_update
    BEFORE UPDATE OF project_id,document_id ON doc_dependencies
    WHEN NOT EXISTS (SELECT 1 FROM project_documents WHERE id=NEW.document_id AND project_id=NEW.project_id)
    BEGIN SELECT RAISE(ABORT,'document_project_mismatch'); END;

    CREATE TABLE IF NOT EXISTS lint_results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      rule_id TEXT NOT NULL,
      severity TEXT NOT NULL CHECK(severity IN ('info','low','medium','high','critical')),
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved','accepted')),
      resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      resolved_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS lint_results_project_status_idx ON lint_results(project_id,status,severity);
  `);
  const peopleColumns = db.prepare("PRAGMA table_info(people)").all().map(column => column.name);
  for (const [name, definition] of [
    ["biography", "TEXT NOT NULL DEFAULT ''"],
    ["education", "TEXT NOT NULL DEFAULT ''"],
    ["experience", "TEXT NOT NULL DEFAULT ''"],
    ["responsibilities", "TEXT NOT NULL DEFAULT ''"],
    ["work_phone", "TEXT NOT NULL DEFAULT ''"],
    ["work_email", "TEXT NOT NULL DEFAULT ''"]
  ]) {
    if (!peopleColumns.includes(name)) db.exec(`ALTER TABLE people ADD COLUMN ${name} ${definition}`);
  }
  db.prepare("INSERT OR IGNORE INTO dossier_schema_migrations(version) VALUES(?)").run(DOSSIER_SCHEMA_VERSION);
  return { version: DOSSIER_SCHEMA_VERSION };
}
