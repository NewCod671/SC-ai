import React, { useEffect, useState } from "react";
import { ArrowDownToLine, Check, FileText, Pencil, Save, X } from "lucide-react";
import "./audit-workflow.css";

async function readResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}

function reportSections(markdown = "") {
  const sections = [];
  let section = { title: "Overview", rawLines: [], explicitHeading: false };
  for (const raw of String(markdown || "").split(/\r?\n/)) {
    const trimmed = raw.trim();
    const heading = trimmed.match(/^#{1,2}\s+(.+)$/);
    if (heading) {
      if (section.rawLines.some(Boolean) || section.explicitHeading) sections.push(section);
      section = { title: heading[1], rawLines: [], explicitHeading: true };
    } else {
      section.rawLines.push(raw);
    }
  }
  if (section.rawLines.some(Boolean) || section.explicitHeading || !sections.length) sections.push(section);
  return sections.map(item => ({
    ...item,
    body: item.rawLines.join("\n").trim(),
    lines: item.rawLines.map(line => line.trim()).filter(Boolean)
  }));
}

function rebuildMarkdown(sections) {
  return sections
    .map(sec => (sec.explicitHeading !== false ? `## ${sec.title}\n\n${sec.body}` : sec.body).trim())
    .filter(Boolean)
    .join("\n\n");
}

function parseContentBlocks(lines) {
  const blocks = [];
  let tableRows = null;
  for (const line of lines) {
    if (line.startsWith("|")) {
      if (/^\|?\s*:?-{2,}/.test(line)) continue;
      const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
      if (!tableRows) {
        tableRows = [];
        blocks.push({ kind: "table", rows: tableRows });
      }
      tableRows.push(cells);
      continue;
    }
    tableRows = null;
    blocks.push({ kind: "line", text: line });
  }
  return blocks;
}

function renderConfirmedMarks(text) {
  return String(text || "")
    .split(/(\[TO BE CONFIRMED\])/)
    .map((part, partIndex) => (part === "[TO BE CONFIRMED]" ? <mark key={partIndex}>{part}</mark> : part));
}

function criteriaTone(cell) {
  const key = String(cell || "").trim().toLowerCase();
  if (key === "major" || key === "major nc") return "major";
  if (key === "minor" || key === "minor nc") return "minor";
  if (key === "ofi") return "ofi";
  if (key === "conformity" || key === "c") return "conformity";
  return "";
}

function ReportReader({ report, onSaved }) {
  const [selectedSection, setSelectedSection] = useState(0);
  const [editing, setEditing] = useState(false);
  const [fullMode, setFullMode] = useState(false);
  const [draftTitle, setDraftTitle] = useState(report.title);
  const [draftMarkdown, setDraftMarkdown] = useState(report.content_markdown);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");

  useEffect(() => {
    setDraftTitle(report.title);
    setDraftMarkdown(report.content_markdown);
    setEditing(false);
    setFullMode(false);
    setSaveError("");
    setSaveNotice("");
  }, [report.id, report.title, report.content_markdown]);

  const sections = reportSections(editing ? draftMarkdown : report.content_markdown);
  const safeIndex = Math.min(selectedSection, Math.max(0, sections.length - 1));
  const section = sections[safeIndex] || { title: "Overview", body: "", lines: [] };
  const isIAClose = report.model === "iaclose-template";
  const isIssued = report.review_status === "Issued";
  const dirty = draftTitle !== report.title || draftMarkdown !== report.content_markdown;
  const blocks = parseContentBlocks(section.lines);

  function updateSection(field, value) {
    const next = sections.map((sec, idx) => (idx === safeIndex ? { ...sec, [field]: value } : sec));
    setDraftMarkdown(rebuildMarkdown(next));
  }

  async function saveEdits() {
    setSaving(true);
    setSaveError("");
    setSaveNotice("");
    try {
      const { document } = await readResponse(await fetch(`/api/audit/documents/${report.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: draftTitle, contentMarkdown: draftMarkdown })
      }));
      onSaved(document);
      setEditing(false);
      setSaveNotice("Document saved.");
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function cancelEdits() {
    setDraftTitle(report.title);
    setDraftMarkdown(report.content_markdown);
    setEditing(false);
    setFullMode(false);
    setSaveError("");
  }

  return <article className="panel report-reader">
    <header className="report-reader-header">
      <div>
        <h3>{editing ? draftTitle || report.title : report.title}</h3>
        <time>{new Date(report.created_at.replace(" ", "T") + "Z").toLocaleString()} · {report.review_status}</time>
      </div>
      <div className="report-header-actions">
        {!isIssued && !editing && <button type="button" className="secondary-button" onClick={() => { setSaveNotice(""); setEditing(true); }}>
          <Pencil size={15}/> Edit
        </button>}
        {editing && <>
          <button type="button" className="secondary-button" disabled={saving} onClick={() => setFullMode(value => !value)}>
            {fullMode ? "Edit section" : "Edit all"}
          </button>
          <button type="button" className="secondary-button" disabled={saving} onClick={cancelEdits}>
            <X size={15}/> Cancel
          </button>
          <button type="button" className="primary-button" disabled={saving || !dirty || !draftMarkdown.trim()} onClick={saveEdits}>
            <Save size={15}/> {saving ? "Saving…" : "Save"}
          </button>
        </>}
        {dirty ? <span className="report-unsaved-hint">Save changes before downloading</span> : (
          <a className="secondary-button" href={`/api/audit/documents/${report.id}/export/${isIAClose ? "pptx" : "docx"}`}>
            <ArrowDownToLine size={16}/> {isIAClose ? "Download PowerPoint" : "Download Word"}
          </a>
        )}
      </div>
    </header>
    {saveError && <p role="alert" className="notice">{saveError}</p>}
    {saveNotice && <p role="status" className="notice"><Check size={15}/> {saveNotice}</p>}
    <div className="report-reader-layout">
      <nav className="report-section-nav" aria-label="Report sections">
        {sections.map(({ title }, index) => <button key={index} type="button"
          aria-current={index === safeIndex ? "true" : undefined}
          onClick={() => setSelectedSection(index)}>
          {title}
        </button>)}
      </nav>
      <section className="report-section-content" aria-labelledby="report-section-title" key={editing ? `edit-${fullMode ? "all" : safeIndex}` : safeIndex}>
        {editing ? (
          <div className="report-editor">
            <label className="audit-field">Document title
              <input value={draftTitle} maxLength={200} disabled={saving} onChange={event => setDraftTitle(event.target.value)}/>
            </label>
            {fullMode ? (
              <label className="audit-field">Full document Markdown (use ## Heading per slide/section)
                <textarea className="report-editor-textarea full" rows={20} disabled={saving} value={draftMarkdown} onChange={event => setDraftMarkdown(event.target.value)}/>
              </label>
            ) : <>
              <label className="audit-field">Section / Slide heading
                <input value={section.title} maxLength={200} disabled={saving} onChange={event => updateSection("title", event.target.value)}/>
              </label>
              <label className="audit-field">Section content (Markdown, bullets, or | Table | cells |)
                <textarea className="report-editor-textarea" rows={14} disabled={saving} value={section.body} onChange={event => updateSection("body", event.target.value)}/>
              </label>
            </>}
          </div>
        ) : <>
          <h4 id="report-section-title">{section.title}</h4>
          {blocks.map((block, bIdx) => {
            if (block.kind === "table") {
              const [headerRow, ...bodyRows] = block.rows;
              return <div className="report-table-wrap" key={bIdx}>
                <table className="report-table">
                  {headerRow && <thead><tr>{headerRow.map((cell, cIdx) => <th key={cIdx}>{cell}</th>)}</tr></thead>}
                  <tbody>
                    {bodyRows.map((row, rIdx) => <tr key={rIdx}>
                      {row.map((cell, cIdx) => {
                        const tone = cIdx <= 1 ? criteriaTone(cell) : "";
                        return <td key={cIdx}>
                          {tone ? <span className={`criteria-pill ${tone}`}>{cell}</span> : renderConfirmedMarks(cell)}
                        </td>;
                      })}
                    </tr>)}
                  </tbody>
                </table>
              </div>;
            }
            const line = block.text;
            if (/^#{3,6}\s+/.test(line)) return <h5 key={bIdx}>{line.replace(/^#+\s+/, "")}</h5>;
            const text = line.replace(/^[-*]\s+/, "").replaceAll("**", "");
            return <p key={bIdx} className={/^[-*]\s/.test(line) ? "report-bullet" : undefined}>
              {renderConfirmedMarks(text)}
            </p>;
          })}
        </>}
      </section>
    </div>
  </article>;
}

export default function AuditWorkspace({ initialProjectId = "", onProjectChange }) {
  const [projects, setProjects] = useState(null);
  const [projectId, setProjectId] = useState("");
  const [reports, setReports] = useState(null);
  const [reportId, setReportId] = useState(null);
  const [generating, setGenerating] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const route = `/api/audit/projects/${encodeURIComponent(projectId)}`;

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/audit/projects", { signal: request.signal }).then(readResponse).then(data => {
      setProjects(data.projects);
      const preferred = initialProjectId && data.projects.some(p => p.id === initialProjectId)
        ? initialProjectId
        : (data.projects[0]?.id || "");
      setProjectId(preferred);
    }).catch(err => {
      if (!request.signal.aborted) {
        setProjects([]);
        setError(err.message);
      }
    });
    return () => request.abort();
  }, []);

  useEffect(() => {
    if (initialProjectId && projects?.some(p => p.id === initialProjectId) && initialProjectId !== projectId) {
      setReports(null);
      setReportId(null);
      setError("");
      setNotice("");
      setProjectId(initialProjectId);
    }
  }, [initialProjectId, projects]);

  useEffect(() => {
    if (!projectId) return;
    const request = new AbortController();
    fetch(route, { signal: request.signal }).then(readResponse).then(data => {
      if (!request.signal.aborted) setReports(data.documents.filter(doc => doc.document_type === "audit_report" || doc.model === "iaclose-template"));
    }).catch(err => {
      if (!request.signal.aborted) {
        setError(err.message);
        setReports([]);
      }
    });
    return () => request.abort();
  }, [projectId, route]);

  async function generateReport(documentType) {
    setGenerating(documentType);
    setError("");
    setNotice("");
    try {
      const { document } = await readResponse(await fetch(`${route}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentType })
      }));
      setReports(current => [document, ...current]);
      setReportId(document.id);
      setNotice(documentType === "iaclose" ? "IACLOSE generated." : "Audit report generated.");
    } catch (err) {
      setError(err.message);
    } finally {
      setGenerating(null);
    }
  }

  const selectedReport = reports?.find(report => report.id === reportId) || reports?.[0];
  return <section className="module-page audit-workspace">
    <div className="module-heading"><span className="module-icon mint"><FileText size={24}/></span><div><h2>Audit Report</h2><p>Generate an audit report or IACLOSE presentation from the linked checklist and project documents.</p></div></div>
    {error && <p role="alert" className="notice">{error}</p>}
    {notice && <p role="status" className="notice">{notice}</p>}
    {projects?.length > 0 && <div className="audit-project-picker panel">
      <label htmlFor="audit-project-select">Project</label>
      <select id="audit-project-select" value={projectId} disabled={Boolean(generating)} onChange={event => {
        setReports(null);
        setReportId(null);
        setError("");
        setNotice("");
        setProjectId(event.target.value);
        onProjectChange?.(event.target.value);
      }}>
        {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
      <div className="audit-report-generate-actions">
        <button type="button" className="primary-button" disabled={reports === null || Boolean(generating)} onClick={() => generateReport("audit_report")}>
          {generating === "audit_report" ? "Generating…" : "Generate Audit Report"}
        </button>
        <button type="button" className="secondary-button" disabled={reports === null || Boolean(generating)} onClick={() => generateReport("iaclose")}>
          {generating === "iaclose" ? "Generating…" : "Generate IACLOSE"}
        </button>
      </div>
    </div>}
    {projects === null && <p role="status">Loading projects…</p>}
    {projects?.length === 0 && !error && <p>No accessible projects.</p>}
    {projectId && reports === null && <p role="status">Loading reports…</p>}
    {reports?.length === 0 && <p>No reports generated for this project.</p>}
    {selectedReport && <>
      {reports.length > 1 && <label className="report-version-picker">Generated document
        <select value={selectedReport.id} onChange={event => setReportId(Number(event.target.value))}>
          {reports.map(report => <option key={report.id} value={report.id}>
            {report.model === "iaclose-template" ? "IACLOSE" : "Audit Report"} · {new Date(report.created_at.replace(" ", "T") + "Z").toLocaleString()} · {report.review_status}
          </option>)}
        </select>
      </label>}
      <ReportReader key={selectedReport.id} report={selectedReport} onSaved={updated => {
        setReports(current => current.map(item => item.id === updated.id ? updated : item));
      }}/>
    </>}
  </section>;
}
