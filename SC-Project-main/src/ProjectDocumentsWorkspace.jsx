import {auditSchedule} from "../shared/work-calendar.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { nextDocumentWorkflowPage } from "../shared/workflow-order.js";
import { projectDownloadFilename, responseFilename } from "../shared/download-filenames.js";
import ExampleTemplatePanel from "./ExampleTemplatePanel.jsx";
import ProjectDossierWorkspace from "./ProjectDossierWorkspace.jsx";
import { IAClosePanel } from "./AuditWorkspace.jsx";
import CarWorkbookPanel from "./CarWorkbookPanel.jsx";
import { AlertCircle, ArrowDownToLine, BrainCircuit, Check, CheckCircle2, FileCheck2, FileText, LoaderCircle, Plus, RefreshCw, Save, Search, ShieldCheck, Upload, X } from "lucide-react";
import { masterTemplateFields } from "../shared/masterTemplateFields.js";
import "./project-documents.css";

const auditPlanDossierFields = ["client.registered_address", "engagement.departments"];

const categoryTitles = {
  manload: "Manload Source Documents",
  proposal: "Proposal Source Documents",
  kickoff: "Kick-off Source Documents",
  audit: "Internal Audit Planning & Assessment",
  checklist: "Internal Audit Checklist & Notes",
  audit_report: "Internal Audit Report",
  car: "Corrective Action Requests",
  report: "Audit Report & CAR Sources",
  close: "Close Meeting Summary",
  policy: "Policy & Procedure"
};
const categoryTypes = {
  manload: ["manload"],
  proposal: ["proposal", "org_chart", "timeline", "team_profile"],
  kickoff: ["kickoff"],
  audit: ["audit_plan", "audit_checklist", "audit_note"],
  audit_plan: ["audit_plan"],
  checklist: ["audit_checklist", "audit_note"],
  audit_report: ["audit_report"],
  car: ["car_form"],
  report: ["audit_report", "car_form"],
  close: ["close_meeting"],
  policy: ["isms_manual", "policy", "procedure", "user_access_procedure"]
};
const labels = {
  manload: "Manload",
  proposal: "Proposal",
  org_chart: "Organization Chart",
  timeline: "Project Timeline",
  team_profile: "Team Profile",
  kickoff: "Kickoff Presentation",
  audit_plan: "Audit Plan",
  audit_checklist: "Audit Checklist",
  audit_note: "Audit Note",
  audit_report: "Audit Report",
  car_form: "Corrective Action Request Form",
  close_meeting: "Close Meeting Slide - Audit Summary",
  isms_manual: "ISMS Manual",
  policy: "IT Security Policy",
  procedure: "Internal Audit Procedure",
  user_access_procedure: "User Access Management Procedure"
};
const exportFormats = {
  audit_plan: "docx",
  audit_checklist: "xlsx",
  audit_note: "docx",
  audit_report: "docx",
  car_form: "xlsx",
  isms_manual: "docx",
  policy: "docx",
  procedure: "docx",
  user_access_procedure: "docx",
  close_meeting: "pptx"
};
const masterTemplateKeyByType = {
  isms_manual: "isms_manual",
  policy: "security_policy",
  procedure: "internal_audit_procedure",
  user_access_procedure: "user_access_procedure"
};
const documentControlFields = [
  ["documentCode", "Document code", false], ["revision", "Revision", false], ["effectiveDate", "Effective date", false],
  ["reviewDate", "Next review date", false], ["classification", "Classification", false],
  ["preparedBy", "Prepared by", false], ["preparedDate", "Prepared date", false],
  ["reviewedBy", "Reviewed by", false], ["reviewedDate", "Review date", false],
  ["approvedBy", "Approved by", false], ["approvedDate", "Approval date", false]
];
const formFields = {
  audit_plan: [
    ...documentControlFields,
    ["standard", "Audit standard", false], ["objective", "Audit objective", true], ["scope", "Scope", true],
    ["criteria", "Audit criteria", true], ["method", "Audit method", true], ["locations", "Locations", false],
    ["auditDates", "Audit dates", false], ["auditTeam", "Audit team and roles", true], ["auditeeContact", "Auditee contact / department", true], ["agenda", "Schedule and agenda", true],
    ["risks", "Risks and dependencies", true], ["references", "References and source documents", true]
  ],
  audit_report: [
    ...documentControlFields,
    ["standard", "Audit standard", false], ["objective", "Audit objective", true], ["scope", "Audit scope", true],
    ["criteria", "Audit criteria", true], ["method", "Audit approach", true], ["auditDates", "Audit dates", false], ["locations", "Audit locations", true],
    ["auditTeam", "Audit team and roles", true], ["auditeeContact", "Auditee and contacts", true], ["findingsSummary", "Findings and classification summary", true],
    ["findingDetails", "Finding details / references", true],
    ["conclusion", "Conclusion", true], ["recommendations", "Recommendations", true], ["reviewerChecklist", "Reviewer checklist", true],
    ["references", "References and evidence sources", true]
  ],
  car_form: [
    ["standard", "Audit standard", false], ["auditDates", "Audit dates", false],
    ["documentCode", "CAR / report number", false], ["revision", "Revision", false], ["issueDate", "Issue date", false],
    ["preparedBy", "Prepared by", false], ["preparedDate", "Prepared date", false], ["reviewedBy", "Reviewed by", false],
    ["reviewedDate", "Review date", false], ["approvedBy", "Approved by", false], ["approvedDate", "Approval date", false],
    ["controlReference", "Control or clause", false], ["classification", "Classification", false], ["department", "Department", false],
    ["findingTitle", "Finding title", true], ["evidence", "Objective evidence / finding description", true], ["evidenceSource", "Evidence source", true],
    ["impact", "Impact", true], ["rootCause", "Root cause", true], ["correction", "Correction", true],
    ["correctiveAction", "Corrective action plan", true], ["actionOwner", "Responsible person", false], ["dueDate", "Planned implementation date", false],
    ["actualImplementationDate", "Actual implementation date", false], ["implementationEvidence", "Implementation evidence", true],
    ["concernedManager", "Concerned department manager", false], ["effectivenessCheck", "Effectiveness check and closure", true], ["effectivenessDate", "Verification date", false]
  ],
  audit_checklist: [
    ...documentControlFields,
    ["standard", "Audit standard", false], ["scope", "Scope", true], ["locations", "Audit location", false], ["auditeeContact", "Auditee / department", true],
    ["auditDates", "Audit dates", false], ["checklistItems", "Checklist rows", true, "One row per line: control | requirement | question | expected evidence | result | auditor note"],
    ["references", "References and source documents", true]
  ],
  audit_note: [
    ...documentControlFields,
    ["sessionDate", "Session date and time", false], ["session", "Session or process", false],
    ["department", "Department / auditee", false], ["participants", "Participants and roles", true],
    ["controlReference", "Control or requirement reference", false], ["evidence", "Evidence reviewed", true],
    ["observations", "Auditor notes and observations", true], ["openQuestions", "Open questions", true],
    ["followUp", "Follow-up actions", true]
  ],
  close_meeting: [
    ...documentControlFields,
    ["meetingDate", "Meeting date", false], ["engagement", "Engagement and attendees", true],
    ["objective", "Audit objective", true], ["scope", "Audit scope", true], ["resultsSummary", "Audit summary", true],
    ["findingsSummary", "Confirmed findings and classification counts", true], ["decisions", "Decisions and open items", true],
    ["nextSteps", "Next steps", true], ["ownersAndDates", "Owners and due dates", true]
  ]
};

async function readResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (data.error) throw new Error(data.error);
    if (response.status === 413) throw new Error("The request payload is too large for the proxy (HTTP 413).");
    if ([502, 503, 504, 530].includes(response.status)) throw new Error(`Backend tunnel or server is temporarily unreachable (HTTP ${response.status}).`);
    throw new Error(`The request could not be completed (HTTP ${response.status}).`);
  }
  return data;
}

function blankFields(type) {
  const values = Object.fromEntries((formFields[type] || []).map(([key]) => [key, ""]));
  const template = masterTemplateFields[masterTemplateKeyByType[type]];
  if (template) values.templateValues = Object.fromEntries(template.tokens.map(item => [item.token, ""]));
  return values;
}

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function useProjectDocuments(category, projectId) {
  const [documents, setDocuments] = useState([]);
  const [confirmedFindings, setConfirmedFindings] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loadedKey, setLoadedKey] = useState("");
  const requestSequence = useRef(0);
  const requestKey = `${category}:${projectId || ""}`;
  const activeKey = useRef(requestKey);
  activeKey.current = requestKey;
  const reload = async () => {
    const sequence = ++requestSequence.current;
    if (!projectId) { setDocuments([]); setError(""); setLoadedKey(requestKey); setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const data = await readResponse(await fetch(`/api/project-documents/projects/${encodeURIComponent(projectId)}?category=${encodeURIComponent(category)}`));
      if (sequence === requestSequence.current) { setDocuments(Array.isArray(data.documents) ? data.documents : []); setConfirmedFindings(data.confirmedFindings || []); setLoadedKey(requestKey); }
    } catch (e) { if (sequence === requestSequence.current) { setDocuments([]); setConfirmedFindings([]); setError(e.message); setLoadedKey(requestKey); } }
    finally { if (sequence === requestSequence.current) setLoading(false); }
  };
  useEffect(() => { reload(); return () => { requestSequence.current++; }; }, [category, projectId]);
  const currentDocuments = loadedKey === requestKey ? documents : [];
  const updateDocuments = (expectedProjectId, updater) => {
    if (activeKey.current !== `${category}:${expectedProjectId || ""}`) return;
    setDocuments(updater);
  };
  return { documents: currentDocuments, confirmedFindings: loadedKey === requestKey ? confirmedFindings : [], updateDocuments, loading: loading || Boolean(projectId && loadedKey !== requestKey), error: loadedKey === requestKey ? error : "", reload };
}

function ImportSourcePanel({ category, project, onImported }) {
  const types = categoryTypes[category] || [];
  const [documentType, setDocumentType] = useState(types[0] || "");
  const [file, setFile] = useState(null);
  const [confirmProjectId, setConfirmProjectId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => { setDocumentType(types[0] || ""); setFile(null); setConfirmProjectId(""); setError(""); setNotice(""); }, [category, project?.id]);

  const importFile = async e => {
    e.preventDefault();
    if (!project || !file || busy || confirmProjectId !== project.id) return;
    const form = e.currentTarget;
    setBusy(true); setError(""); setNotice("");
    try {
      if (file.size > 12 * 1024 * 1024) throw new Error("Files must be 12 MB or smaller.");
      const fileBase64 = await fileToBase64(file);
      const data = await readResponse(await fetch(`/api/project-documents/projects/${encodeURIComponent(project.id)}/import`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, documentType, filename: file.name, fileBase64, confirmProjectId })
      }));
      setFile(null);
      const input = form?.querySelector('input[type="file"]');
      if (input) input.value = "";
      onImported?.(data.document);
      const suggestion = data.suggestedType && data.suggestedType !== documentType ? ` Filename suggests ${labels[data.suggestedType] || data.suggestedType}; check the selected type.` : "";
      const scanMessage = data.extraction?.scanned ? " No selectable text was found; this file needs OCR before its content can be used." : "";
      setNotice(`${labels[documentType]} source saved to ${project.id}.${suggestion}${scanMessage}`);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  if (!project) return null;
  return <section className="panel project-doc-panel project-doc-import">
    <div className="panel-heading"><div><h3>Import and read a source file</h3><p>Extraction runs locally on this server. The file and extracted text stay with this project and are not sent to AI.</p></div><Upload size={18}/></div>
    {error && <div className="auth-error project-doc-alert"><AlertCircle size={15}/><span>{error}</span></div>}
    {notice && <div className="project-doc-success"><CheckCircle2 size={15}/><span>{notice}</span></div>}
    <form className="project-doc-form" onSubmit={importFile}>
      <div className="project-doc-target"><ShieldCheck size={17}/><div><b>{project.name} · {project.client}</b><span>Files are stored only under project {project.id}. A file that identifies another accessible project is rejected.</span></div></div>
      <div className="project-doc-grid two">
        <label className="project-doc-field">Document type<select value={documentType} onChange={e => setDocumentType(e.target.value)}>{types.map(type => <option key={type} value={type}>{labels[type]}</option>)}</select></label>
        <label className="project-doc-field">Source file<input required type="file" accept=".docx,.xlsx,.pptx,.pdf" onChange={e => setFile(e.target.files?.[0] || null)}/><small>DOCX, XLSX, PPTX or text-based PDF · max 12 MB</small></label>
      </div>
      <div className="project-doc-grid two project-doc-confirm-grid"><label className="project-doc-field">Confirm Project ID<input value={confirmProjectId} onChange={e => setConfirmProjectId(e.target.value)} placeholder={project.id} autoComplete="off" spellCheck="false"/></label><div className="project-doc-confirm-note">Selected client: <b>{project.client}</b><br/>Selected project: <b>{project.id}</b></div></div>
      <div className="project-doc-actions"><button className="primary-button" type="submit" disabled={busy || !file || confirmProjectId !== project.id}><Upload size={14}/>{busy ? "Reading and saving..." : "Read and import"}</button><span>Imported source files begin as unreviewed records.</span></div>
    </form>
  </section>;
}

function DocumentIntelligencePanel({ project }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [answer, setAnswer] = useState(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);
  useEffect(() => { setQuery(""); setResults([]); setAnswer(null); setError(""); setSearched(false); }, [project?.id]);
  const runSearch = async event => {
    event.preventDefault();
    if (!project || !query.trim() || busy) return;
    setBusy(true); setError(""); setResults([]); setAnswer(null); setSearched(false);
    try {
      const data = await readResponse(await fetch(`/api/knowledge/projects/${encodeURIComponent(project.id)}/search`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: query.trim(), limit: 8 })
      }));
      setResults(Array.isArray(data.results) ? data.results : []);
      setSearched(true);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const askQwen = async () => {
    if (!project || !query.trim() || asking) return;
    setAsking(true); setError(""); setAnswer(null);
    try {
      const data = await readResponse(await fetch(`/api/knowledge/projects/${encodeURIComponent(project.id)}/answer`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: query.trim() })
      }));
      setAnswer(data);
    } catch (e) { setError(e.message); }
    finally { setAsking(false); }
  };
  return <section className="panel project-doc-panel project-knowledge-panel">
    <div className="panel-heading"><div><h3>Document Intelligence</h3><p>Search with BGE-M3 or ask Qwen using retrieved source passages. Both run locally and respect your project and page access.</p></div><BrainCircuit size={19}/></div>
    <form className="project-knowledge-search" onSubmit={runSearch}>
      <label className="project-doc-field" htmlFor="project-knowledge-query">Search this project's documents</label>
      <div className="project-knowledge-search-row"><input id="project-knowledge-query" value={query} onChange={event => { setQuery(event.target.value); setAnswer(null); }} maxLength={2000} placeholder="e.g. privileged access review frequency" /><button className="secondary-button" type="submit" disabled={busy || asking || !query.trim()}><Search size={14}/>{busy ? "Searching..." : "Search sources"}</button><button className="primary-button" type="button" onClick={askQwen} disabled={busy || asking || !query.trim()}><BrainCircuit size={14}/>{asking ? "Asking Qwen..." : "Ask Qwen"}</button></div>
      <small>Only successfully extracted and indexed documents are searchable. Import a source and select “Index for AI search” to add it.</small>
    </form>
    {error && <div className="auth-error project-doc-alert"><AlertCircle size={14}/><span>{error}</span></div>}
    {answer && <section className="project-knowledge-answer">
      <div className="project-knowledge-answer-head"><b>Qwen answer · Draft</b><span>{answer.model || "Local model"}{answer.insufficientEvidence ? " · Evidence insufficient" : " · Source-validated citations"}</span></div>
      <p>{answer.answer}</p>
      {!!answer.citations?.length && <div className="project-knowledge-citations"><b>Sources</b>{answer.citations.map((citation,index) => <article key={`${citation.documentId}-${citation.chunkIndex}-${index}`}><span>{citation.title} · {citation.sourceFilename} · Segment {citation.chunkIndex + 1}</span><q>{citation.quote}</q><small>Document #{citation.documentId} · SHA-256 {citation.sourceSha256?.slice(0,12)}…</small></article>)}</div>}
      <small>AI output is advisory. Verify the cited source passages before using the answer in an engagement document.</small>
    </section>}
    {searched && !results.length && <div className="project-knowledge-empty">No indexed passages matched this query. Check whether the source documents have been indexed.</div>}
    {!!results.length && <div className="project-knowledge-results">{results.map((result,index) => <article className="project-knowledge-result" key={`${result.documentId}-${result.chunkIndex}-${index}`}>
      <div><b>{result.title}</b><span>{result.sourceFilename} · {labels[result.documentType] || result.documentType} · Similarity {result.score.toFixed(3)}</span></div>
      <p>{result.content}</p>
      <small>Source document #{result.documentId} · Text segment {result.chunkIndex + 1} · SHA-256 {result.sourceSha256?.slice(0,12)}…</small>
    </article>)}</div>}
  </section>;
}

function DocumentCard({ document, project, userRole, userId, onUpdated, onEdit, showIndexing = true }) {
  const [busy, setBusy] = useState(false);
  const [indexing, setIndexing] = useState(false);
  const [indexNotice, setIndexNotice] = useState("");
  const [error, setError] = useState("");
  const canReview = ["admin", "manager"].includes(userRole);
  const fields = useMemo(() => {
    try { return document.content_json ? JSON.parse(document.content_json) : {}; }
    catch { return {}; }
  }, [document.content_json]);
  const canEdit = document.origin === "draft" && document.review_status !== "Issued" && (document.created_by === userId || canReview);

  const download = async endpoint => {
    setBusy(true); setError("");
    try {
      const response = await fetch(endpoint);
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || "Download failed.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = endpoint.includes("/source") ? document.source_filename : responseFilename(response)||projectDownloadFilename(project,document.document_type,exportFormats[document.document_type]);
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const changeStatus = async reviewStatus => {
    setBusy(true); setError("");
    try {
      const data = await readResponse(await fetch(`/api/project-documents/${document.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reviewStatus }) }));
      onUpdated(data.document);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const indexForAI = async () => {
    setIndexing(true); setError(""); setIndexNotice("");
    try {
      const data = await readResponse(await fetch(`/api/knowledge/projects/${encodeURIComponent(project.id)}/documents/${document.id}/index`, { method: "POST" }));
      setIndexNotice(`Indexed ${data.index.chunksIndexed} text segments with ${data.index.embeddingModel} (${data.index.dimensions} dimensions).`);
    } catch (e) { setError(e.message); }
    finally { setIndexing(false); }
  };

  return <article className="project-document-card">
    <div className="project-document-card-head"><div><small>{labels[document.document_type] || document.document_type} · {document.origin === "imported" ? document.source_filename : new Date(document.created_at + "Z").toLocaleString()}</small><h4>{document.title}</h4></div><span className={`project-doc-state ${document.review_status === "Issued" || document.review_status === "Reviewed" ? "approved" : "pending"}`}>{document.review_status}</span></div>
    {error && <div className="auth-error project-doc-alert"><AlertCircle size={14}/><span>{error}</span></div>}
    {document.origin === "imported" ? <>
      <div className="project-doc-file-meta">{(document.file_size / 1024 / 1024).toFixed(document.file_size < 1024 * 1024 ? 2 : 1)} MB · SHA-256 {document.sha256?.slice(0, 16)}… · {document.source_filename?.split(".").pop()?.toUpperCase()}</div>
      {document.extraction_status === "needs_ocr" && <div className="project-doc-extraction-warning"><AlertCircle size={14}/>This file appears scanned or contains too little selectable text. Run OCR before relying on its content.</div>}
      {document.extraction_status === "truncated" && <div className="project-doc-extraction-warning"><AlertCircle size={14}/>Extraction reached the safe text limit. Treat this as a partial extract and split the source before using it.</div>}
      {indexNotice && <div className="project-doc-success project-doc-index-notice"><CheckCircle2 size={14}/><span>{indexNotice}</span></div>}
      <details className="project-doc-preview"><summary>View extracted text</summary>{document.extracted_text ? <pre>{document.extracted_text.slice(0, 50000)}{document.extracted_text.length > 50000 ? "\n\n[Preview clipped to 50,000 characters. Stored extraction is capped at 180,000 characters.]" : ""}</pre> : <div className="project-doc-empty-text"><AlertCircle size={15}/>No selectable text was extracted. This may be a scanned PDF; run OCR before using it as source content.</div>}</details>
      <div className="project-doc-actions"><button className="secondary-button" onClick={() => download(`/api/project-documents/${document.id}/source`)} disabled={busy || indexing}><ArrowDownToLine size={14}/> Download source</button>{showIndexing && document.extraction_status === "read" && <button className="secondary-button" onClick={indexForAI} disabled={busy || indexing}><BrainCircuit size={14}/>{indexing ? "Embedding locally..." : "Index for AI search"}</button>}{canReview && document.review_status === "Imported" && <button className="secondary-button" onClick={() => changeStatus("Reviewed")} disabled={busy || indexing}><CheckCircle2 size={14}/> Mark source reviewed</button>}</div>
    </> : <>
      <pre className="project-doc-draft-preview">{document.content_markdown}</pre>
      {document.source_document_id && <small className="project-doc-provenance">Linked to source document #{document.source_document_id} in this project.</small>}
      <div className="project-doc-actions"><button className="secondary-button" onClick={() => download(`/api/project-documents/${document.id}/export/${exportFormats[document.document_type]}`)} disabled={busy}><ArrowDownToLine size={14}/> Export .{exportFormats[document.document_type]}</button>{canEdit && <button className="secondary-button" onClick={() => onEdit(document, fields)}><FileText size={14}/> Edit draft</button>}{canReview && document.review_status === "Draft" && <button className="secondary-button" onClick={() => changeStatus("Reviewed")} disabled={busy}><CheckCircle2 size={14}/> Mark reviewed</button>}{canReview && document.review_status === "Reviewed" && <button className="primary-button" onClick={() => changeStatus("Issued")} disabled={busy}><Check size={14}/> Issue document</button>}</div>
    </>}
  </article>;
}

export function ProjectDocumentSources({ category, project, userRole, userId }) {
  const { documents, updateDocuments, loading, error, reload } = useProjectDocuments(category, project?.id);
  const sourceDocs = documents.filter(document => document.origin === "imported");
  if (!project) return null;
  return <section className="project-documents-workspace">
    <ImportSourcePanel category={category} project={project} onImported={document => { if (document.project_id === project.id) updateDocuments(project.id, current => [document, ...current]); }}/>
    <DocumentIntelligencePanel project={project}/>
    <section className="panel project-doc-panel">
      <div className="panel-heading"><div><h3>Imported source files</h3><p>Source files are restricted to this selected project.</p></div><div className="project-doc-heading-actions"><span className="planning-count">{sourceDocs.length} files</span><button className="secondary-button" onClick={reload} disabled={loading}><RefreshCw size={14}/> Refresh</button></div></div>
      {error && <div className="auth-error project-doc-alert"><AlertCircle size={15}/><span>{error}</span></div>}
      {loading ? <div className="empty-state"><LoaderCircle className="spin" size={20}/><b>Loading project sources...</b></div> : !sourceDocs.length ? <div className="empty-state"><FileText size={22}/><b>No source files imported</b><span>Choose a file, confirm the project ID and import it to this project.</span></div> : <div className="project-doc-list">{sourceDocs.map(document => <DocumentCard key={document.id} document={document} project={project} userRole={userRole} userId={userId} onUpdated={updated => updateDocuments(project.id, current => current.map(item => item.id === updated.id ? updated : item))}/>)}</div>}
    </section>
  </section>;
}

export default function ProjectDocumentsWorkspace({ mode, userRole, userId, initialProjectId = "", onProjectChange, navigate, allowedPages = [] }) {
  const category = mode;
  const isClose = category === "close";
  const isCar = category === "car";
  const [projects, setProjects] = useState([]);
  const [projectId, setProjectId] = useState("");
  useEffect(() => {
    if (projects.some(project => project.id === initialProjectId)) setProjectId(initialProjectId);
  }, [initialProjectId, projects]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [pageError, setPageError] = useState("");
  const [notice, setNotice] = useState("");
  const [documentType, setDocumentType] = useState((categoryTypes[category] || [])[0] || "");
  const [fields, setFields] = useState(blankFields((categoryTypes[category] || [])[0] || ""));
  const [confirmProjectId, setConfirmProjectId] = useState("");
  const [editingDocumentId, setEditingDocumentId] = useState(null);
  const [saving, setSaving] = useState(false);
  const { documents, confirmedFindings, updateDocuments, loading, error, reload } = useProjectDocuments(category, isClose || isCar ? "" : projectId);
  const [findingId, setFindingId] = useState("");
  const [loadingDraftInputs, setLoadingDraftInputs] = useState(false);
  const inputRequest = useRef(0);
  useEffect(() => {
    setFindingId("");
    setLoadingDraftInputs(false);
    return () => { inputRequest.current++; };
  }, [projectId, documentType]);
  const canReview = ["admin", "manager"].includes(userRole);
  const project = useMemo(() => projects.find(row => row.id === projectId) || null, [projects, projectId]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/project-documents/projects?category=${encodeURIComponent(category)}`).then(readResponse).then(data => {
      if (!alive) return;
      const rows = Array.isArray(data.projects) ? data.projects : [];
      setProjects(rows);
      if (rows.length) setProjectId(rows.find(row => row.id === initialProjectId)?.id || rows[0].id);
    }).catch(e => { if (alive) setPageError(e.message); }).finally(() => { if (alive) setLoadingProjects(false); });
    return () => { alive = false; };
  }, [category]);
  useEffect(() => {
    setConfirmProjectId("");
    setEditingDocumentId(null);
    setDocumentType((categoryTypes[category] || [])[0] || "");
    setFields(blankFields((categoryTypes[category] || [])[0] || ""));
  }, [category, projectId]);

  const editableTypes = useMemo(() => (categoryTypes[category] || []).filter(type => !["manload","proposal","org_chart","timeline","team_profile","kickoff"].includes(type)), [category]);
  const importedSources = documents.filter(document => document.origin === "imported");
  const savedDrafts = documents.filter(document => document.origin === "draft");
  const selectType = type => { setDocumentType(type); setFields(blankFields(type)); setEditingDocumentId(null); setNotice(""); };

  const saveDraft = async e => {
    e.preventDefault();
    if (!project || saving || confirmProjectId !== project.id) return;
    setSaving(true); setPageError(""); setNotice("");
    try {
      const endpoint = editingDocumentId ? `/api/project-documents/${editingDocumentId}` : `/api/project-documents/projects/${encodeURIComponent(project.id)}/drafts`;
      const method = editingDocumentId ? "PATCH" : "POST";
      const data = await readResponse(await fetch(endpoint, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ category, documentType, fields, confirmProjectId }) }));
      if (data.document.project_id === project.id) {
        if (editingDocumentId) updateDocuments(project.id, current => current.map(document => document.id === data.document.id ? data.document : document));
        else updateDocuments(project.id, current => [data.document, ...current]);
      }
      setFields(blankFields(documentType)); setEditingDocumentId(null); setConfirmProjectId("");
      setNotice(`${labels[documentType]} draft saved to project ${project.id}.`);
    } catch (e) { setPageError(e.message); }
    finally { setSaving(false); }
  };
  const editDraft = (document, documentFields) => {
    setDocumentType(document.document_type);
    setFields({ ...blankFields(document.document_type), ...documentFields });
    setEditingDocumentId(document.id);
    setConfirmProjectId("");
    setNotice(`Editing ${document.title}. Saving will return it to Draft status.`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const updateDocument = updated => { if (updated.project_id === project?.id) updateDocuments(project.id, current => current.map(document => document.id === updated.id ? updated : document)); };
  const selectProject = nextProjectId => {
    setProjectId(nextProjectId);
    onProjectChange?.(nextProjectId);
    setConfirmProjectId("");
    setEditingDocumentId(null);
    setDocumentType((categoryTypes[category] || [])[0] || "");
    setFields(blankFields((categoryTypes[category] || [])[0] || ""));
    setNotice("");
    setPageError("");
  };
  const activeTemplate = masterTemplateFields[masterTemplateKeyByType[documentType]];
  const useWorkflowInputs = async () => {
    const request = ++inputRequest.current;
    setLoadingDraftInputs(true); setPageError(""); setNotice("");
    try {
      const query = new URLSearchParams({category, findingId});
      const data = await readResponse(await fetch(`/api/project-documents/projects/${encodeURIComponent(projectId)}/draft-inputs/${encodeURIComponent(documentType)}?${query}`));
      if (request !== inputRequest.current) return;
      setFields(current => {
        const next = {...current};
        for (const [field,value] of Object.entries(data.fields || {})) {
          if (!value) continue;
          if (field === "templateValues") {
            const merged = { ...(current.templateValues || {}) };
            for (const [token, tokenValue] of Object.entries(value || {})) {
              if (tokenValue && !merged[token]) merged[token] = tokenValue;
            }
            next.templateValues = merged;
          }
          else if (!current[field] || documentType === "car_form") next[field] = value;
        }
        return next;
      });
      setNotice("Project inputs applied. Review the draft before saving.");
    } catch(e) {
      if (request === inputRequest.current) setPageError(e.message);
    } finally {
      if (request === inputRequest.current) setLoadingDraftInputs(false);
    }
  };
  const [auditExporting,setAuditExporting]=useState(false);
  const [auditOverride,setAuditOverride]=useState({});
  const override=auditOverride.id===projectId?auditOverride:{};
  const downloadAuditPlan=async()=>{
    if(!project||auditExporting)return;
    setAuditExporting(true);setPageError("");setNotice("");
    try{
      const r=await fetch(`/api/planning/projects/${encodeURIComponent(project.id)}/template-export/audit_plan${override.days?"?"+new URLSearchParams({days:override.days,start:override.start}):""}`);
      if(!r.ok)throw Error((await r.json().catch(()=>({}))).error||"Audit Plan export failed.");
      const url=URL.createObjectURL(await r.blob()),a=document.createElement("a");
      const filename=responseFilename(r)||projectDownloadFilename(project,"audit_plan","docx");
      a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      setNotice("Audit Plan draft downloaded.");
    }catch(e){setPageError(e.message);}finally{setAuditExporting(false);}
  };
  const nextPage = nextDocumentWorkflowPage(category);
  const isAuditPlan = category === "audit_plan";
  const canUseAuditInputs = isAuditPlan && allowedPages.includes("Manload");
  const [auditInputs,setAuditInputs] = useState(null);
  const [auditInputsError,setAuditInputsError] = useState("");
  const [auditInputsLoading,setAuditInputsLoading] = useState(false);
  const [auditRefresh,setAuditRefresh] = useState(0);
  useEffect(() => {
    let alive = true;
    setAuditInputsError("");setAuditInputsLoading(false);
    if (!projectId || !canUseAuditInputs) return;
    setAuditInputsLoading(true);
    fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/audit-plan-inputs`,{cache:"no-store"})
      .then(readResponse).then(data=>{if(alive)setAuditInputs({...data,projectId});})
      .catch(e=>{if(alive){setAuditInputs(null);setAuditInputsError(e.message);}})
      .finally(()=>{if(alive)setAuditInputsLoading(false);});
    return ()=>{alive=false;};
  },[projectId,canUseAuditInputs,auditRefresh]);

  let auditPreview;
  if(override.id){try{auditPreview=auditSchedule(override.start,Number(override.days));}catch{/* Invalid input disables export. */}}
  const documentCards = <div className="project-doc-list">{documents.map(document => <DocumentCard key={document.id} document={document} project={project} userRole={userRole} userId={userId} onUpdated={updateDocument} onEdit={editDraft} showIndexing={!isAuditPlan}/>)}</div>;

  return <section className="module-page project-documents-page">
    {!isAuditPlan && <div className="module-heading"><span className="module-icon blue"><FileCheck2 size={24}/></span><div><small>SC WORKFLOW</small><h2>{categoryTitles[category] || "Project Documents"}</h2><p>{isClose ? "Generate an IACLOSE presentation from the linked checklist and project documents." : isCar ? "Generate a multi-sheet CAR workbook (File 9 format — 1 sheet per finding) with Colab AI-shortened audit findings." : "Read project sources locally, create working drafts, and export Office files."}</p></div></div>}
    {pageError && <div className="auth-error project-doc-alert"><AlertCircle size={15}/><span>{pageError}</span></div>}
    {notice && <div className="project-doc-success"><CheckCircle2 size={15}/><span>{notice}</span><button className="icon-button" aria-label="Dismiss notice" onClick={() => setNotice("")}><X size={14}/></button></div>}
    {loadingProjects ? <div className="empty-state"><LoaderCircle className="spin" size={21}/><b>Loading accessible projects...</b></div> : !projects.length ? <div className="notice"><ShieldCheck size={18}/><div><b>No accessible projects</b><p>Create a project or ask an administrator to assign your project access first.</p></div></div> : <>
      <div className="project-doc-project-picker panel"><label htmlFor="project-doc-project">Project</label><select id="project-doc-project" value={projectId} onChange={e => selectProject(e.target.value)} disabled={auditExporting}>{projects.map(row => <option key={row.id} value={row.id}>{row.name} · {row.client} · {row.project_code||row.id}</option>)}</select><button className="secondary-button" onClick={()=>{reload();setAuditRefresh(n=>n+1);}} disabled={loading||auditInputsLoading||auditExporting}><RefreshCw size={14}/> Refresh</button></div>
      {project && <>
        {isClose&&<IAClosePanel projectId={project.id} userRole={userRole} refreshKey={auditRefresh}/>}
        {isCar&&<CarWorkbookPanel projectId={project.id} userRole={userRole} refreshKey={auditRefresh}/>}
        {category==="audit_plan"&&<section className="panel project-doc-panel">
          <div className="panel-heading"><div><h3>Audit plan details</h3><p>Review the proposed agenda, lead auditor, client attendees and time zone in Word before issuing.</p></div></div>
          {!canUseAuditInputs ? <p>Manload access is required to generate the reference-template document.</p> : <>
            {auditInputsLoading&&<p role="status">Checking saved project details…</p>}
            {auditInputsError&&<div className="auth-error" role="alert">{auditInputsError}</div>}
            {auditInputs?.projectId===projectId&&<div className="project-doc-form">
              <div className="audit-plan-input-grid">
                <label>Audit start<input type="date" value={override.start??auditInputs.dates[0]??""} onChange={e=>setAuditOverride({id:projectId,start:e.target.value,days:override.days||auditInputs.dates.length||1})}/></label>
                <label>Working days<input type="number" min="1" max="60" value={override.days??(auditInputs.dates.length||"")} onChange={e=>setAuditOverride({id:projectId,start:override.start??auditInputs.dates[0]??"",days:e.target.value})}/></label>
                <button className="secondary-button" onClick={()=>setAuditOverride({})}>Use saved dates</button>
              </div>
              {override.id&&<p role="status">{auditPreview?"Word draft only · "+auditPreview.join(", ")+" · Timeline unchanged.":"Choose a start date and 1–60 working days."}</p>}
              <dl className="audit-plan-input-grid">
                <div><dt>Audit schedule</dt><dd>{auditInputs.dates?.length?`${auditInputs.dates.length} working ${auditInputs.dates.length===1?"day":"days"}`:"To confirm"}</dd><dd>{auditInputs.dates?.length?`${auditInputs.dates[0]}${auditInputs.dates.length>1?" to "+auditInputs.dates.at(-1):""}`:"Set dates in Proposal → Timeline"}</dd><dd>{auditInputs.explicit?"Approved audit brief":"Internal Audit activity"}</dd></div>
                <div><dt>Audit method</dt><dd>{auditInputs.mode==="[TO BE CONFIRMED]"?"To confirm":auditInputs.mode}</dd></div>
                <div><dt>Assigned auditors</dt>{auditInputs.assigned?.length?auditInputs.assigned.map(member=><dd key={member.name+"|"+member.role}>{member.name} · {member.role}</dd>):<dd>To confirm in Manload</dd>}</div>
                <div><dt>Scope of Work</dt><dd>{auditInputs.hasScope?"Saved project scope available":"Detailed scope needed"}</dd></div>
                <div><dt>Client address</dt><dd>{auditInputs.address||"To confirm"}</dd></div>
                <div><dt>In-scope departments</dt><dd>{auditInputs.departments?.join(", ")||(auditInputs.departmentCount?`${auditInputs.departmentCount} recorded · names to confirm`:"To confirm")}</dd></div>
              </dl>
              {auditInputs.conflict&&<div className="auth-error" role="alert">Approved audit dates differ from the C2 timeline. Reconcile before issue.</div>}
              <details key={projectId} className="project-doc-disclosure audit-plan-edit">
                <summary>Edit address and departments</summary>
                <ProjectDossierWorkspace project={project} fieldIds={auditPlanDossierFields} onSaved={()=>setAuditRefresh(n=>n+1)}/>
              </details>
            </div>}
            <div className="project-doc-actions"><button className="primary-button" type="button" disabled={Boolean(override.id&&!auditPreview)||auditExporting||auditInputsLoading||auditInputs?.projectId!==projectId||!auditInputs?.hasPlan} onClick={downloadAuditPlan}><ArrowDownToLine size={14}/>{auditExporting?"Preparing…":"Generate & Download Audit Plan (.docx)"}</button>{auditInputs?.projectId===projectId&&(!auditInputs.hasScope||!auditInputs.assigned?.length)&&<button className="secondary-button" type="button" onClick={()=>navigate?.("Manload",projectId)}>Open Manload</button>}{allowedPages.includes("Proposal")&&auditInputs?.projectId===projectId&&(!auditInputs.dates?.length||auditInputs.conflict)&&<button className="secondary-button" type="button" onClick={()=>navigate?.("Proposal",projectId)}>Open Proposal Timeline</button>}</div>
          </>}
        </section>}
        {!isAuditPlan&&!isClose&&!isCar&&<ExampleTemplatePanel key={projectId} category={category} projectId={projectId}/>}
        {!isAuditPlan&&!isClose&&!isCar&&<><ImportSourcePanel category={category} project={project} onImported={document => { if (document.project_id === project.id) updateDocuments(project.id, current => [document, ...current]); }}/>
        <DocumentIntelligencePanel project={project}/></>}
        {!isClose && !isCar && editableTypes.length > 0 && (category!=="audit_plan"||editingDocumentId) && <section className="panel project-doc-panel">
          <div className="panel-heading"><div><h3>{editingDocumentId ? "Edit Draft" : "Create a Structured Working Draft"}</h3><p>{isAuditPlan?"Edit this saved draft.":"Prepare and review project-specific content before exporting the draft."}</p></div><FileText size={18}/></div>
          {error && <div className="auth-error project-doc-alert"><AlertCircle size={15}/><span>{error}</span></div>}
          <form className="project-doc-form" onSubmit={saveDraft}>
            <div className="project-doc-grid two"><label className="project-doc-field">Document type<select value={documentType} onChange={e => selectType(e.target.value)}>{editableTypes.map(type => <option key={type} value={type}>{labels[type]}</option>)}</select></label><label className="project-doc-field">Supporting source from this project<select value={fields.sourceDocumentId || ""} onChange={e => setFields(current => ({ ...current, sourceDocumentId: e.target.value }))}><option value="">No source linked</option>{importedSources.map(document => <option key={document.id} value={document.id}>{document.source_filename}</option>)}</select><small>Imported references from other projects are never available here.</small></label></div>
            {!editingDocumentId&&documentType!=="audit_note"&&<div className="project-doc-actions">
              {documentType==="car_form"&&<label className="project-doc-field">Confirmed finding<select value={findingId} disabled={loadingDraftInputs} onChange={e=>{setFindingId(e.target.value);setFields(blankFields(documentType));}}>
                <option value="">Select a finding</option>{confirmedFindings.map(finding=><option key={finding.id} value={finding.id}>{finding.control_ref} · {finding.classification} · {finding.title}</option>)}
              </select></label>}
              <button className="secondary-button" type="button" disabled={loadingDraftInputs||saving||(documentType==="car_form"&&!findingId)} onClick={useWorkflowInputs}>{loadingDraftInputs?"Loading...":"Populate from Project Records"}</button>
            </div>}
            <div className="project-doc-fields-grid">{(formFields[documentType] || []).map(([key, label, multiline, placeholder]) => <label className={`project-doc-field ${multiline ? "wide" : ""}`} key={key}>{label}{multiline ? <textarea value={fields[key] || ""} onChange={e => setFields(current => ({ ...current, [key]: e.target.value }))} placeholder={placeholder || "Enter verified project information"}/> : <input value={fields[key] || ""} onChange={e => setFields(current => ({ ...current, [key]: e.target.value }))} placeholder="Enter verified project information"/>}{key === "checklistItems" && <small>Columns export to Excel: control, topic, question, evidence, result and auditor notes.</small>}</label>)}</div>
            {activeTemplate && <section className="project-template-inputs">
              <div className="panel-heading"><div><h4>Fields found in the organization template</h4><p>Fill only the placeholders that apply. Blank fields stay visibly marked for completion in the Word file.</p></div></div>
              {activeTemplate.tokens.some(item => item.token === "[LOGO]") && <p className="project-template-note">The logo is an image placeholder. Insert the approved logo in Word after exporting.</p>}
              {[...new Set(activeTemplate.tokens.filter(item => item.token !== "[LOGO]").map(item => item.group))].map(group => {
                const groupFields = activeTemplate.tokens.filter(item => item.group === group && item.token !== "[LOGO]");
                return <details className="project-template-group" key={group}><summary>{group}<span>{groupFields.length} fields</span></summary><div className="project-doc-fields-grid">{groupFields.map(item => <label className={`project-doc-field ${item.multiline ? "wide" : ""}`} key={item.token}>{item.label}{item.multiline ? <textarea value={fields.templateValues?.[item.token] || ""} onChange={e => setFields(current => ({ ...current, templateValues: { ...(current.templateValues || {}), [item.token]: e.target.value } }))} placeholder="Enter approved organization information"/> : <input value={fields.templateValues?.[item.token] || ""} onChange={e => setFields(current => ({ ...current, templateValues: { ...(current.templateValues || {}), [item.token]: e.target.value } }))} placeholder="Enter approved organization information"/>}</label>)}</div></details>;
              })}
            </section>}
            <div className="project-doc-grid two project-doc-confirm-grid"><label className="project-doc-field">Confirm Project ID<input value={confirmProjectId} onChange={e => setConfirmProjectId(e.target.value)} placeholder={project.id} autoComplete="off" spellCheck="false"/></label><div className="project-doc-confirm-note">Client: <b>{project.client}</b><br/>Project: <b>{project.id}</b></div></div>
            <div className="project-doc-actions"><button className="primary-button" type="submit" disabled={saving || confirmProjectId !== project.id}><Save size={14}/>{saving ? "Saving..." : editingDocumentId ? "Save draft revision" : "Save draft"}</button>{editingDocumentId && <button className="secondary-button" type="button" onClick={() => { setEditingDocumentId(null); setFields(blankFields(documentType)); setConfirmProjectId(""); }}>Cancel edit</button>}<span>{canReview ? "A reviewer must review the draft before it is issued." : "A Reviewer, Manager or Admin must review this draft before issue."}</span></div>
          </form>
        </section>}
        {!isClose && !isCar && (isAuditPlan ? <>
          {error && !editingDocumentId && <div className="auth-error project-doc-alert" role="alert"><AlertCircle size={15}/><span>Saved documents could not be loaded. {error}</span></div>}
          {documents.length > 0 && <details key={projectId} className="panel project-doc-panel project-doc-disclosure">
            <summary>Saved supporting documents ({documents.length})</summary>
            {documentCards}
          </details>}
        </> : <section className="panel project-doc-panel">
          <div className="panel-heading"><div><h3>Project Document Register</h3><p>Imported files and drafts visible only in {project.name}.</p></div><div className="project-doc-heading-actions"><span className="planning-count">{documents.length} documents</span><button className="secondary-button" onClick={reload} disabled={loading}><RefreshCw size={14}/> Refresh</button></div></div>
          {error && <div className="auth-error project-doc-alert"><AlertCircle size={15}/><span>{error}</span></div>}
          {loading ? <div className="empty-state"><LoaderCircle className="spin" size={20}/><b>Loading project documents...</b></div> : !documents.length ? <div className="empty-state"><FileText size={22}/><b>No documents yet</b><span>Import a source or save a structured draft for this project.</span></div> : documentCards}
        </section>)}
        {nextPage&&allowedPages.includes(nextPage)&&<div className="project-doc-actions"><button className={isAuditPlan?"secondary-button":"primary-button"} type="button" disabled={saving||loadingDraftInputs||auditExporting} onClick={()=>navigate?.(nextPage,projectId)}>Continue to {nextPage}</button></div>}
      </>}
    </>}
  </section>;
}
