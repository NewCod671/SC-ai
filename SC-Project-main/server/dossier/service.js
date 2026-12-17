import { createHash } from "node:crypto";
import fieldRegistry from "../../shared/fieldRegistry.json" with { type: "json" };

const mappedFields = Object.fromEntries(Object.entries(fieldRegistry.fields)
  .filter(([, field]) => field.mappingStatus === "mapped" && field.storage && field.dossierPath)
  .map(([fieldId, field]) => [fieldId, field]));

function parseArray(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}

function defaultClient() {
  return { legal_name: "", trading_name: "", contracting_party: "", end_user: "", registered_address: "", country: "" };
}

function defaultEngagement() {
  return {
    project_code: "", standards: [], certification_type: null, service_type: "",
    start_date: null, target_date: null, delivery_mode: null, comms_language: "",
    doc_language: "", sites: [], departments: [], headcount: null, primary_storage: "",
    third_parties: [], exclusions: [],
  };
}

function serializeField(field, value) {
  if (field.type === "string") {
    if (value === null) return "";
    if (typeof value !== "string") throw new Error("invalid_field_value");
    const normalized = value.trim();
    if (normalized.length > 2_000) throw new Error("field_value_too_long");
    return normalized;
  }
  if (field.type === "string[]") {
    if (value === null) return "[]";
    if (!Array.isArray(value) || value.length > 100 || value.some(item => typeof item !== "string" || item.trim().length > 200)) throw new Error("invalid_field_value");
    return JSON.stringify([...new Set(value.map(item => item.trim()).filter(Boolean))]);
  }
  if (field.type === "integer") {
    if (value === null || value === "") return null;
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 0 || number > 1_000_000) throw new Error("invalid_field_value");
    return number;
  }
  if (field.type === "date") {
    if (value === null || value === "") return null;
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value) throw new Error("invalid_field_value");
    return value;
  }
  if (field.type === "enum") {
    if (value === null || value === "") return null;
    const allowed = field.dossierPath === "engagement.certification_type"
      ? ["first", "surveillance", "recert"]
      : field.dossierPath === "engagement.delivery_mode"
        ? ["onsite", "offsite", "hybrid"]
        : [];
    if (!allowed.includes(value)) throw new Error("invalid_field_value");
    return value;
  }
  throw new Error("unsupported_field_type");
}

function valueForProvenance(field, storedValue) {
  if (field.type === "string[]") return parseArray(storedValue);
  return storedValue;
}

export function getProjectDossier(db, projectId) {
  const project = db.prepare("SELECT id,name,client,stage FROM projects WHERE id=?").get(String(projectId));
  if (!project) return null;
  const engagementRow = db.prepare("SELECT * FROM engagements WHERE project_id=?").get(project.id);
  const clientRow = engagementRow?.client_id
    ? db.prepare("SELECT * FROM clients WHERE id=?").get(engagementRow.client_id)
    : null;
  const client = { ...defaultClient() };
  if (clientRow) {
    for (const key of Object.keys(client)) client[key] = clientRow[key] || "";
  }
  const engagement = { ...defaultEngagement() };
  if (engagementRow) {
    engagement.project_code = engagementRow.project_code || "";
    engagement.standards = parseArray(engagementRow.standards_json);
    engagement.certification_type = engagementRow.certification_type || null;
    engagement.service_type = engagementRow.service_type || "";
    engagement.start_date = engagementRow.start_date || null;
    engagement.target_date = engagementRow.target_date || null;
    engagement.delivery_mode = engagementRow.delivery_mode || null;
    engagement.comms_language = engagementRow.comms_language || "";
    engagement.doc_language = engagementRow.doc_language || "";
    engagement.sites = parseArray(engagementRow.sites_json);
    engagement.departments = parseArray(engagementRow.departments_json);
    engagement.headcount = engagementRow.headcount ?? null;
    engagement.primary_storage = engagementRow.primary_storage || "";
    engagement.third_parties = parseArray(engagementRow.third_parties_json);
    engagement.exclusions = parseArray(engagementRow.exclusions_json);
  }
  const provenance = {};
  for (const row of db.prepare(`
    SELECT field_path,status,source_type,source_ref,quote,confidence,actor_user_id,created_at,value_hash
    FROM field_provenance WHERE project_id=? ORDER BY id DESC
  `).all(project.id)) {
    if (!provenance[row.field_path]) provenance[row.field_path] = {
      status: row.status, sourceType: row.source_type, sourceRef: row.source_ref,
      quote: row.quote, confidence: row.confidence, actorUserId: row.actor_user_id,
      updatedAt: row.created_at.replace(" ", "T").replace(/(T\d{2}:\d{2}:\d{2})$/, "$1Z"), valueHash: row.value_hash,
    };
  }
  return {
    project: { id: project.id, name: project.name, stage: project.stage, legacyClientLabel: project.client || "" },
    client,
    engagement,
    provenance,
    completeness: {
      client: Object.values(client).filter(value => value !== "").length,
      engagement: Object.values(engagement).filter(value => value !== null && value !== "" && (!Array.isArray(value) || value.length)).length,
      totalClientFields: Object.keys(client).length,
      totalEngagementFields: Object.keys(engagement).length,
    },
  };
}

export function patchProjectDossier(db, { projectId, fields, actorUserId } = {}) {
  const project = db.prepare("SELECT id FROM projects WHERE id=?").get(String(projectId || ""));
  if (!project) throw new Error("project_not_found");
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new Error("fields_object_required");
  const entries = Object.entries(fields);
  if (!entries.length || entries.length > 21) throw new Error("invalid_field_count");
  const normalized = entries.map(([fieldPath, value]) => {
    const field = mappedFields[fieldPath];
    if (!field) throw new Error("field_not_editable");
    const [table, column] = field.storage.split(".");
    if (!["clients", "engagements"].includes(table) || !/^[a-z_]+$/.test(column)) throw new Error("invalid_field_mapping");
    return { fieldPath, field, table, column, value: serializeField(field, value) };
  });

  db.exec("BEGIN IMMEDIATE");
  try {
    let clientId = db.prepare("SELECT client_id FROM engagements WHERE project_id=?").get(project.id)?.client_id ?? null;
    const clientFields = normalized.filter(item => item.table === "clients");
    if (clientFields.length && !clientId) {
      const result = db.prepare("INSERT INTO clients(created_by,updated_by) VALUES(?,?)").run(actorUserId || null, actorUserId || null);
      clientId = Number(result.lastInsertRowid);
    }
    db.prepare("INSERT INTO engagements(project_id,client_id) VALUES(?,?) ON CONFLICT(project_id) DO NOTHING").run(project.id, clientId);
    if (clientId) db.prepare("UPDATE engagements SET client_id=COALESCE(client_id,?),updated_at=CURRENT_TIMESTAMP WHERE project_id=?").run(clientId, project.id);

    for (const item of normalized) {
      const targetId = item.table === "clients" ? clientId : project.id;
      if (item.table === "clients") {
        db.prepare(`UPDATE clients SET ${item.column}=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`).run(item.value, actorUserId || null, targetId);
      } else {
        db.prepare(`UPDATE engagements SET ${item.column}=?,updated_at=CURRENT_TIMESTAMP WHERE project_id=?`).run(item.value, targetId);
      }
      const valueJson = JSON.stringify(valueForProvenance(item.field, item.value));
      const valueHash = createHash("sha256").update(valueJson).digest("hex");
      db.prepare(`
        INSERT INTO field_provenance(project_id,entity_type,entity_id,field_path,value_json,value_hash,status,source_type,source_ref,quote,confidence,actor_user_id)
        VALUES(?,?,?,?,?,?,?,'user','manual','',NULL,?)
      `).run(project.id, item.table === "clients" ? "client" : "engagement", String(targetId), item.fieldPath, valueJson, valueHash, ["null",'""',"[]"].includes(valueJson) ? "empty" : "entered", Number(actorUserId) || null);
    }
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch {}
    throw error;
  }
  return getProjectDossier(db, project.id);
}
