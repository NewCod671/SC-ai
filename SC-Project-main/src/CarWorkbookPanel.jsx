import React, { useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, BrainCircuit, Check, Pencil, Plus, Save, Trash2, X } from "lucide-react";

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

function parseCarPayload(raw) {
  try {
    const parsed = JSON.parse(raw || "{}");
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.items)) {
      return { meta: parsed.meta || {}, items: parsed.items };
    }
  } catch {}
  return null;
}

function badgeTone(classification) {
  const key = String(classification || "").toLowerCase();
  if (key.includes("major")) return "major";
  if (key.includes("minor")) return "minor";
  if (key.includes("ofi") || key.includes("opportunity") || key.includes("improvement")) return "ofi";
  return "";
}

function shortBadge(classification) {
  const key = String(classification || "").toLowerCase();
  if (key.includes("major")) return "Major";
  if (key.includes("minor")) return "Minor";
  if (key.includes("ofi") || key.includes("opportunity") || key.includes("improvement")) return "OFI";
  return classification || "CAR";
}

async function summarizeCarItemsSequentially(docId, totalItems, { onProgress, onUpdated } = {}) {
  let aiUsed = false;
  let aiModel = "";
  let aiWarning = "";
  let completedCount = 0;
  for (let idx = 0; idx < totalItems; idx++) {
    onProgress?.(`Summarizing with Colab AI (${idx + 1}/${totalItems})…`);
    const result = await readResponse(await fetch(`/api/audit/documents/${docId}/summarize-car`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ itemIndex: idx })
    }));
    onUpdated?.(result.document);
    if (result.aiModel) aiModel = result.aiModel;
    if (result.aiWarning) aiWarning = result.aiWarning;
    if (result.aiUsed) {
      aiUsed = true;
      completedCount++;
    } else {
      break;
    }
  }
  return { aiUsed, aiModel, aiWarning, completedCount };
}

function CarWorkbookReader({ document, onSaved, canReview, teamProfiles = [] }) {
  const initialPayload = useMemo(() => parseCarPayload(document.content_markdown) || { meta: {}, items: [] }, [document.content_markdown]);
  const [selectedTab, setSelectedTab] = useState(1); // 0 = Cover & Requestor, 1..N = CAR sheets
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(document.title);
  const [draftPayload, setDraftPayload] = useState(initialPayload);
  const [saving, setSaving] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [summarizeProgress, setSummarizeProgress] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");

  useEffect(() => {
    setEditing(false);
    setSaveError("");
    setSaveNotice("");
    setSelectedTab(initialPayload.items.length ? 1 : 0);
  }, [document.id]);

  useEffect(() => {
    setDraftTitle(document.title);
    setDraftPayload(initialPayload);
  }, [document.id, document.title, initialPayload]);

  const activePayload = editing ? draftPayload : initialPayload;
  const items = activePayload.items || [];
  const meta = activePayload.meta || {};
  const maxTab = items.length;
  const safeTab = Math.min(selectedTab, maxTab);
  const activeItem = safeTab > 0 ? items[safeTab - 1] : null;
  const isIssued = document.review_status === "Issued";
  const currentJson = useMemo(() => JSON.stringify({ version: 1, meta, items }), [meta, items]);
  const dirty = editing && (draftTitle !== document.title || currentJson !== document.content_markdown);

  function startEditing() {
    setDraftTitle(document.title);
    setDraftPayload(JSON.parse(JSON.stringify(initialPayload)));
    setSaveError("");
    setSaveNotice("");
    setEditing(true);
  }

  function cancelEdits() {
    setDraftTitle(document.title);
    setDraftPayload(initialPayload);
    setEditing(false);
    setSaveError("");
  }

  function updateMeta(field, value) {
    setDraftPayload(prev => ({ ...prev, meta: { ...(prev.meta || {}), [field]: value } }));
  }

  function updateMetaFields(patch) {
    setDraftPayload(prev => ({ ...prev, meta: { ...(prev.meta || {}), ...patch } }));
  }

  const { phoneOptions, emailOptions } = useMemo(() => {
    const phones = new Map();
    const emails = new Map();
    for (const p of teamProfiles || []) {
      const phone = String(p.workPhone || "").trim();
      if (phone && !phones.has(phone)) phones.set(phone, `${phone} — ${p.displayName}`);
      const email = String(p.workEmail || "").trim();
      if (email && !emails.has(email)) emails.set(email, `${email} — ${p.displayName}`);
    }
    return {
      phoneOptions: Array.from(phones, ([phone, label]) => ({ phone, label })),
      emailOptions: Array.from(emails, ([email, label]) => ({ email, label }))
    };
  }, [teamProfiles]);

  function selectRequestor(name) {
    const chosen = (teamProfiles || []).find(p => p.displayName === name);
    if (chosen) {
      updateMetaFields({
        requestor: chosen.displayName,
        requestorTel: chosen.workPhone || "",
        requestorEmail: chosen.workEmail || ""
      });
    } else {
      updateMeta("requestor", name);
    }
  }

  function updateItem(index, field, value) {
    setDraftPayload(prev => ({
      ...prev,
      items: prev.items.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    }));
  }

  function addCarItem() {
    setDraftPayload(prev => {
      const nextNum = String(prev.items.length + 1).padStart(3, "0");
      const year = new Date().getUTCFullYear();
      const nextItem = {
        sheetName: `CAR-IA${nextNum}`,
        carNo: `IA${nextNum}/${year}`,
        controlRef: "",
        clauseHeading: "",
        classification: "NC-minor",
        source: "Internal Audit",
        type: "Corrective Action",
        department: "ISMS Team",
        rawFinding: "",
        description: "",
        rootCause: "",
        correction: "",
        correctionDueDate: "",
        correctionOwner: "",
        correctiveAction: "",
        caDueDate: "",
        caOwner: ""
      };
      const nextItems = [...prev.items, nextItem];
      setSelectedTab(nextItems.length);
      return { ...prev, items: nextItems };
    });
  }

  function removeCarItem(index) {
    setDraftPayload(prev => {
      const nextItems = prev.items.filter((_, idx) => idx !== index);
      setSelectedTab(current => Math.min(current, nextItems.length));
      return { ...prev, items: nextItems };
    });
  }

  async function saveEdits() {
    setSaving(true);
    setSaveError("");
    setSaveNotice("");
    try {
      const { document: updated } = await readResponse(await fetch(`/api/audit/documents/${document.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draftTitle.trim() || document.title,
          contentMarkdown: JSON.stringify({ version: 1, meta, items })
        })
      }));
      onSaved(updated);
      setEditing(false);
      setSaveNotice("CAR workbook saved.");
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(reviewStatus) {
    setSaving(true);
    setSaveError("");
    setSaveNotice("");
    try {
      const { document: updated } = await readResponse(await fetch(`/api/audit/documents/${document.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewStatus })
      }));
      onSaved(updated);
      setSaveNotice(`CAR ${reviewStatus.toLowerCase()}.`);
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function summarizeWithAI(itemIndex = null) {
    setSummarizing(true);
    setSummarizeProgress("");
    setSaveError("");
    setSaveNotice("");
    try {
      if (itemIndex !== null) {
        setSummarizeProgress("Summarizing…");
        const result = await readResponse(await fetch(`/api/audit/documents/${document.id}/summarize-car`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemIndex })
        }));
        onSaved(result.document);
        if (result.aiUsed) {
          setSaveNotice(`Summarized with Colab AI (${result.aiModel || "model"}).`);
        } else {
          setSaveNotice(result.aiWarning || "Colab AI was unavailable; kept deterministic short summary.");
        }
      } else {
        const res = await summarizeCarItemsSequentially(document.id, items.length, {
          onProgress: setSummarizeProgress,
          onUpdated: onSaved
        });
        if (res.aiUsed) {
          setSaveNotice(`Summarized ${res.completedCount}/${items.length} findings with Colab AI (${res.aiModel || "model"}).`);
        } else {
          setSaveNotice(res.aiWarning || "Colab AI was unavailable; kept deterministic short summaries.");
        }
      }
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSummarizing(false);
      setSummarizeProgress("");
    }
  }

  const busy = saving || summarizing;

  return <article className="panel report-reader">
    <header className="report-reader-header">
      <div>
        <h3>{editing ? draftTitle || document.title : document.title}</h3>
        <time>
          {items.length} CAR sheets · {new Date(document.created_at.replace(" ", "T") + "Z").toLocaleString()} · {document.review_status}
          {meta.aiSummarized ? ` · Colab AI (${meta.aiModel || "summarized"})` : ""}
        </time>
      </div>
      <div className="report-header-actions">
        {canReview && !isIssued && !editing && !dirty && (
          <button type="button" disabled={busy} className="primary-button"
            onClick={() => changeStatus(document.review_status === "Reviewed" ? "Issued" : "Reviewed")}>
            {document.review_status === "Reviewed" ? "Issue" : "Review"}
          </button>
        )}
        {!isIssued && !editing && (
          <button type="button" className="secondary-button" disabled={busy} onClick={() => summarizeWithAI(null)}>
            <BrainCircuit size={15}/> {summarizing ? (summarizeProgress || "Summarizing…") : "Summarize all (Colab AI)"}
          </button>
        )}
        {!isIssued && !editing && (
          <button type="button" className="secondary-button" disabled={busy} onClick={startEditing}>
            <Pencil size={15}/> Edit
          </button>
        )}
        {editing && <>
          <button type="button" className="secondary-button" disabled={busy} onClick={addCarItem}>
            <Plus size={15}/> Add CAR sheet
          </button>
          <button type="button" className="secondary-button" disabled={busy} onClick={cancelEdits}>
            <X size={15}/> Cancel
          </button>
          <button type="button" className="primary-button" disabled={busy || !dirty || !items.length} onClick={saveEdits}>
            <Save size={15}/> {saving ? "Saving…" : "Save"}
          </button>
        </>}
        {dirty ? <span className="report-unsaved-hint">Save changes before downloading</span> : (
          <a className="secondary-button" href={`/api/audit/documents/${document.id}/export/xlsx`}>
            <ArrowDownToLine size={16}/> Download Excel (.xlsx)
          </a>
        )}
      </div>
    </header>
    {saveError && <p role="alert" className="notice">{saveError}</p>}
    {saveNotice && <p role="status" className="notice"><Check size={15}/> {saveNotice}</p>}
    {meta.aiWarning && !saveNotice && <p role="status" className="notice">{meta.aiWarning}</p>}
    <div className="report-reader-layout">
      <nav className="report-section-nav" aria-label="CAR sheets">
        <button type="button" aria-current={safeTab === 0 ? "true" : undefined} onClick={() => setSelectedTab(0)}>
          Cover &amp; Requestor
        </button>
        {items.map((item, idx) => (
          <button key={idx} type="button" className="car-nav-item"
            aria-current={safeTab === idx + 1 ? "true" : undefined}
            onClick={() => setSelectedTab(idx + 1)}>
            <span className="car-nav-meta">
              <span>{item.sheetName || `CAR-IA${String(idx + 1).padStart(3, "0")}`}</span>
              <small>{item.controlRef || item.department}</small>
            </span>
            <span className={`criteria-pill ${badgeTone(item.classification)}`}>{shortBadge(item.classification)}</span>
          </button>
        ))}
      </nav>
      <section className="report-section-content">
        {safeTab === 0 ? <>
          <h4>Cover &amp; Requestor Details</h4>
          <div className="iaclose-field-list">
            <div className="audit-grid two">
              <label className="audit-field">Document Title
                <input disabled={!editing || busy} value={meta.documentTitle || ""} onChange={e => updateMeta("documentTitle", e.target.value)}/>
              </label>
              <label className="audit-field">Document Code
                <input disabled={!editing || busy} value={meta.documentCode || ""} onChange={e => updateMeta("documentCode", e.target.value)}/>
              </label>
              <label className="audit-field">Revision
                <input disabled={!editing || busy} value={meta.revision || ""} onChange={e => updateMeta("revision", e.target.value)}/>
              </label>
              <label className="audit-field">Issue Date (YYYY-MM-DD)
                <input disabled={!editing || busy} value={meta.issueDate || ""} onChange={e => updateMeta("issueDate", e.target.value)}/>
              </label>
              <label className="audit-field">Effective Date
                <input disabled={!editing || busy} value={meta.effectiveDate || ""} onChange={e => updateMeta("effectiveDate", e.target.value)}/>
              </label>
              <label className="audit-field">Next Review Date
                <input disabled={!editing || busy} value={meta.nextReviewDate || ""} onChange={e => updateMeta("nextReviewDate", e.target.value)}/>
              </label>
              <label className="audit-field">Classification
                <input disabled={!editing || busy} value={meta.classification || ""} onChange={e => updateMeta("classification", e.target.value)}/>
              </label>
              <label className="audit-field">Departments
                <input disabled={!editing || busy} value={meta.department || ""} onChange={e => updateMeta("department", e.target.value)}/>
              </label>
              <label className="audit-field">Requestor Name
                <input
                  list="car-requestor-name-options"
                  disabled={!editing || busy}
                  value={meta.requestor || ""}
                  onChange={e => selectRequestor(e.target.value)}
                  placeholder="Select project team member or type…"
                />
                <datalist id="car-requestor-name-options">
                  {teamProfiles.map(p => (
                    <option
                      key={`${p.id || p.displayName}`}
                      value={p.displayName}
                      label={p.title || "Project Team"}
                    />
                  ))}
                </datalist>
              </label>
              <label className="audit-field">Requestor Section
                <input disabled={!editing || busy} value={meta.requestorSection || ""} onChange={e => updateMeta("requestorSection", e.target.value)}/>
              </label>
              <label className="audit-field">Contact Tel.
                <input
                  list="car-requestor-tel-options"
                  disabled={!editing || busy}
                  value={meta.requestorTel || ""}
                  onChange={e => updateMeta("requestorTel", e.target.value)}
                  placeholder="Select or type phone…"
                />
                <datalist id="car-requestor-tel-options">
                  {phoneOptions.map(o => <option key={o.phone} value={o.phone} label={o.label}/>)}
                </datalist>
              </label>
              <label className="audit-field">Requestor E-mail
                <input
                  list="car-requestor-email-options"
                  disabled={!editing || busy}
                  value={meta.requestorEmail || ""}
                  onChange={e => updateMeta("requestorEmail", e.target.value)}
                  placeholder="Select or type email…"
                />
                <datalist id="car-requestor-email-options">
                  {emailOptions.map(o => <option key={o.email} value={o.email} label={o.label}/>)}
                </datalist>
              </label>
              <label className="audit-field">Prepared By
                <input disabled={!editing || busy} value={meta.preparedBy || ""} onChange={e => updateMeta("preparedBy", e.target.value)}/>
              </label>
              <label className="audit-field">Prepared Designation
                <input disabled={!editing || busy} value={meta.preparedDesignation || ""} onChange={e => updateMeta("preparedDesignation", e.target.value)}/>
              </label>
              <label className="audit-field">Approved By
                <input disabled={!editing || busy} value={meta.approvedBy || ""} onChange={e => updateMeta("approvedBy", e.target.value)}/>
              </label>
              <label className="audit-field">Approved Designation
                <input disabled={!editing || busy} value={meta.approvedDesignation || ""} onChange={e => updateMeta("approvedDesignation", e.target.value)}/>
              </label>
            </div>
          </div>
        </> : activeItem && <>
          <div className="car-ai-finding-head">
            <h4 id="report-section-title" style={{ margin: 0, borderBottom: 0, paddingBottom: 0 }}>
              {activeItem.sheetName} · {activeItem.carNo}
            </h4>
            {editing && items.length > 1 && (
              <button type="button" className="secondary-button iaclose-remove-btn" disabled={busy} onClick={() => removeCarItem(safeTab - 1)}>
                <Trash2 size={14}/> Remove sheet
              </button>
            )}
          </div>
          <div className="iaclose-field-list" style={{ marginTop: 16 }}>
            <div className="audit-grid three">
              <label className="audit-field">Sheet Tab Name
                <input disabled={!editing || busy} maxLength={31} value={activeItem.sheetName || ""} onChange={e => updateItem(safeTab - 1, "sheetName", e.target.value)}/>
              </label>
              <label className="audit-field">CAR No.
                <input disabled={!editing || busy} value={activeItem.carNo || ""} onChange={e => updateItem(safeTab - 1, "carNo", e.target.value)}/>
              </label>
              <label className="audit-field">Concerned Department
                <input disabled={!editing || busy} value={activeItem.department || ""} onChange={e => updateItem(safeTab - 1, "department", e.target.value)}/>
              </label>
            </div>
            <div className="audit-grid two">
              <label className="audit-field">Classification
                <select disabled={!editing || busy} value={activeItem.classification || "NC-minor"} onChange={e => updateItem(safeTab - 1, "classification", e.target.value)}>
                  <option value="NC-major">NC-major</option>
                  <option value="NC-minor">NC-minor</option>
                  <option value="Opportunity For Improvement">Opportunity For Improvement</option>
                </select>
              </label>
              <label className="audit-field">Type
                <select disabled={!editing || busy} value={activeItem.type || "Corrective Action"} onChange={e => updateItem(safeTab - 1, "type", e.target.value)}>
                  <option value="Corrective Action">Corrective Action</option>
                  <option value="Improvement">Improvement</option>
                </select>
              </label>
            </div>
            <label className="audit-field">Clause / Control Heading
              <input disabled={!editing || busy} value={activeItem.clauseHeading || ""} onChange={e => updateItem(safeTab - 1, "clauseHeading", e.target.value)}/>
            </label>
            <div className="car-ai-finding-box">
              <div className="car-ai-finding-head">
                <strong style={{ fontSize: 12 }}>Audit Finding Summary (Colab AI)</strong>
                {!isIssued && !editing && (
                  <button type="button" className="secondary-button iaclose-add-btn" disabled={busy} onClick={() => summarizeWithAI(safeTab - 1)}>
                    <BrainCircuit size={14}/> {summarizing ? "Summarizing…" : "Re-summarize this finding"}
                  </button>
                )}
              </div>
              <label className="audit-field">Description of Problem / Potential Problem
                <textarea rows={4} disabled={!editing || busy} value={activeItem.description || ""} onChange={e => updateItem(safeTab - 1, "description", e.target.value)}/>
              </label>
              {activeItem.rawFinding && (
                <details className="car-raw-details">
                  <summary>Original full finding from Audit Checklist</summary>
                  <p>{activeItem.rawFinding}</p>
                </details>
              )}
            </div>
            <label className="audit-field">Section 2 — Root Cause Analysis
              <textarea rows={3} disabled={!editing || busy} value={activeItem.rootCause || ""} onChange={e => updateItem(safeTab - 1, "rootCause", e.target.value)} placeholder="To be completed by Concerned Department"/>
            </label>
            <label className="audit-field">Correction / Containment
              <textarea rows={3} disabled={!editing || busy} value={activeItem.correction || ""} onChange={e => updateItem(safeTab - 1, "correction", e.target.value)} placeholder="To be completed by Concerned Department"/>
            </label>
            <div className="audit-grid two">
              <label className="audit-field">Correction Planned Implementation Date
                <input disabled={!editing || busy} value={activeItem.correctionDueDate || ""} onChange={e => updateItem(safeTab - 1, "correctionDueDate", e.target.value)}/>
              </label>
              <label className="audit-field">Correction Responsible Person
                <input disabled={!editing || busy} value={activeItem.correctionOwner || ""} onChange={e => updateItem(safeTab - 1, "correctionOwner", e.target.value)}/>
              </label>
            </div>
            <label className="audit-field">Corrective Action Plan
              <textarea rows={3} disabled={!editing || busy} value={activeItem.correctiveAction || ""} onChange={e => updateItem(safeTab - 1, "correctiveAction", e.target.value)} placeholder="To be completed by Concerned Department"/>
            </label>
            <div className="audit-grid two">
              <label className="audit-field">Corrective Action Planned Date
                <input disabled={!editing || busy} value={activeItem.caDueDate || ""} onChange={e => updateItem(safeTab - 1, "caDueDate", e.target.value)}/>
              </label>
              <label className="audit-field">Corrective Action Responsible Person
                <input disabled={!editing || busy} value={activeItem.caOwner || ""} onChange={e => updateItem(safeTab - 1, "caOwner", e.target.value)}/>
              </label>
            </div>
          </div>
        </>}
      </section>
    </div>
  </article>;
}

export default function CarWorkbookPanel({ projectId, userRole, refreshKey = 0 }) {
  const [docs, setDocs] = useState(null);
  const [docId, setDocId] = useState(null);
  const [teamProfiles, setTeamProfiles] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [progressText, setProgressText] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const route = `/api/audit/projects/${encodeURIComponent(projectId || "")}`;

  useEffect(() => {
    setDocs(null);
    setDocId(null);
    setTeamProfiles([]);
    setError("");
    setNotice("");
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    const request = new AbortController();
    fetch(`${route}?scope=car`, { signal: request.signal }).then(readResponse).then(data => {
      if (!request.signal.aborted) {
        setDocs((data.documents || []).filter(doc => doc.model === "car-template"));
        setTeamProfiles(Array.isArray(data.teamProfiles) ? data.teamProfiles : []);
      }
    }).catch(err => {
      if (!request.signal.aborted) {
        setError(err.message);
        setDocs([]);
      }
    });
    return () => request.abort();
  }, [projectId, route, refreshKey]);

  async function generateCar() {
    if (!projectId) return;
    setGenerating(true);
    setProgressText("Creating CAR sheets…");
    setError("");
    setNotice("");
    try {
      const result = await readResponse(await fetch(`${route}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentType: "car_register", useAi: false })
      }));
      setDocs(current => [result.document, ...(current || [])]);
      setDocId(result.document.id);
      const itemCount = parseCarPayload(result.document.content_markdown)?.items?.length || 0;
      if (itemCount > 0) {
        const aiRes = await summarizeCarItemsSequentially(result.document.id, itemCount, {
          onProgress: setProgressText,
          onUpdated: updated => setDocs(current => current.map(item => item.id === updated.id ? updated : item))
        });
        if (aiRes.aiUsed) {
          setNotice(`CAR workbook generated (${aiRes.completedCount}/${itemCount} findings summarized with ${aiRes.aiModel || "Colab AI"}).`);
        } else {
          setNotice(aiRes.aiWarning || "CAR workbook generated with deterministic short summaries.");
        }
      } else {
        setNotice("CAR workbook generated.");
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setGenerating(false);
      setProgressText("");
    }
  }

  const selectedDoc = docs?.find(item => item.id === docId) || docs?.[0];
  return <div className="audit-workspace car-workbook-panel">
    <section className="panel project-doc-panel">
      <div className="panel-heading">
        <div>
          <h3>Corrective Action Request (CAR) Workbook</h3>
          <p>Split each Audit Checklist finding (Major NC, Minor NC, OFI) into its own File 9 worksheet (CAR-IA001, CAR-IA002, …) with Colab AI-shortened audit findings.</p>
        </div>
        <button type="button" className="primary-button" disabled={!projectId || docs === null || generating} onClick={generateCar}>
          {generating ? (progressText || "Generating & Summarizing…") : "Generate CAR (Colab AI)"}
        </button>
      </div>
      {error && <p role="alert" className="notice">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {projectId && docs === null && <p role="status">Loading CAR workbooks…</p>}
      {docs?.length === 0 && <p>No CAR workbooks generated for this project.</p>}
    </section>
    {selectedDoc && <>
      {docs.length > 1 && <label className="report-version-picker">Generated CAR workbook
        <select value={selectedDoc.id} onChange={event => setDocId(Number(event.target.value))}>
          {docs.map(item => <option key={item.id} value={item.id}>
            CAR · {new Date(item.created_at.replace(" ", "T") + "Z").toLocaleString()} · {item.review_status}
          </option>)}
        </select>
      </label>}
      <CarWorkbookReader
        key={selectedDoc.id}
        document={selectedDoc}
        canReview={["admin", "manager"].includes(userRole)}
        teamProfiles={teamProfiles}
        onSaved={updated => setDocs(current => current.map(item => item.id === updated.id ? updated : item))}
      />
    </>}
  </div>;
}
