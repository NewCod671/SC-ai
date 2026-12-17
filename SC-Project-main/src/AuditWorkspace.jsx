import { cleanIAClose } from "../shared/iaclose-standard.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine, Check, FileText, Pencil, Plus, Save, Trash2, Upload, X } from "lucide-react";
import { isReadOnlySummaryItem, parseSectionItems, parseSummaryDashboard, rebuildMarkdown, reportSections, serializeSectionItems } from "../shared/report-sections.js";
import "./audit-workflow.css";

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

function toDraftSections(markdown, withItems = false) {
  return reportSections(markdown).map(sec => (
    withItems ? { ...sec, items: parseSectionItems(sec.body) } : sec
  ));
}

function isLongIACloseField(item) {
  const label = String(item.label || "").toLowerCase();
  const value = String(item.value || "");
  if (value.length >= 85) return true;
  return /^(headline|overview|context|risk|objective|control|subtitle|summary|recommended outcome|next step|discrepancy|requirement|deliverables|organization background|project-specific audit objectives|audit methods|assessment scope|audit schedule|auditee|evidence|impact|recommendation|finding|\d{2}\.)/.test(label);
}

function summaryCellClass(colIndex, value, isGrandTotal = false) {
  if (isGrandTotal) return undefined;
  if (colIndex === 0) return "summary-cell-total";
  if (colIndex === 1) return "summary-cell-comply";
  if (colIndex === 2 && value > 0) return "summary-cell-ofi";
  if (colIndex === 3 && value > 0) return "summary-cell-minor";
  if (colIndex === 4 && value > 0) return "summary-cell-major";
  return undefined;
}

function SummaryDashboardTables({ overview, readOnlyHint = false }) {
  if (!overview) return null;
  const { combinedRows, totalSummary, clauseRows, annexRows } = overview;
  const cols = ["Total", "Comply", "OFI", "NC-Minor", "NC-Major"];
  return <div className="summary-dashboard">
    {readOnlyHint ? (
      <p className="summary-dashboard-hint">ตัวเลขสรุปและตารางผลประเมินด้านล่างคำนวณอัตโนมัติจาก Audit Checklist (ล็อกไว้ไม่ให้แก้ไข เพื่อไม่ให้เพี้ยนจากกราฟ)</p>
    ) : (
      <div className="summary-intro-prose">
        <p>From the risk assessment and the establishment of the Information Security Management System (ISMS) according to the ISO/IEC 27001:2022 information security standards, the consulting team would like to summarize the report results as follows:</p>
        <p>The number of requirements that need improvement compared to the total control processes.</p>
      </div>
    )}
    <div className="summary-table-card">
      <div className="summary-table-banner">COMBINED OVERVIEW &nbsp;|&nbsp; Full Internal Audit Summary</div>
      <div className="report-table-wrap" style={{ margin: 0, border: 0, borderRadius: 0 }}>
        <table className="report-table summary-table">
          <thead><tr><th>Category</th>{cols.map(c => <th key={c}>{c}</th>)}<th>Compliance%</th></tr></thead>
          <tbody>
            {combinedRows.map(row => <tr key={row.label} className={row.isGrandTotal ? "summary-table-grand" : undefined}>
              <td>{row.label}</td>
              {row.values.map((v, idx) => <td key={idx} className={summaryCellClass(idx, v, row.isGrandTotal)}>{v}</td>)}
              <td>{row.compliancePct}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>
    <div className="summary-kpi-wrap">
      <div className="summary-kpi-bar">
        <span className="summary-kpi-pill is-comply">✓ COMPLY = {totalSummary.comply} ({totalSummary.complyPct})</span>
        <span className="summary-kpi-pill is-ofi">◉ OFI = {totalSummary.ofi} ({totalSummary.ofiPct})</span>
        <span className="summary-kpi-pill is-minor">⚠ NC-Minor = {totalSummary.minor} ({totalSummary.minorPct})</span>
        <span className={`summary-kpi-pill ${totalSummary.major > 0 ? "is-major" : "is-major-zero"}`}>✗ NC-Major = {totalSummary.major}</span>
      </div>
      <div className="summary-kpi-subtitle">
        Total: {totalSummary.total} items assessed ({totalSummary.clauseTotal} Clause 4–10 + {totalSummary.annexTotal} Annex A) &nbsp;|&nbsp; Overall Compliance: {totalSummary.compliancePct}
      </div>
    </div>
    {[["Clause 4–10 by Section", "Section", clauseRows], ["Annex A by Domain", "Domain", annexRows]].map(([title, colTitle, rows]) => (
      rows.length > 0 && <div className="summary-table-card" key={title}>
        <div className="summary-table-banner is-sub">AUDIT FINDINGS OVERVIEW &nbsp;|&nbsp; {title}</div>
        <div className="report-table-wrap" style={{ margin: 0, border: 0, borderRadius: 0 }}>
          <table className="report-table summary-table">
            <thead><tr><th>{colTitle}</th>{cols.map(c => <th key={c}>{c}</th>)}<th>Status</th></tr></thead>
            <tbody>
              {rows.map(row => <tr key={row.key}>
                <td>{row.label}</td>
                {row.values.map((v, idx) => <td key={idx} className={summaryCellClass(idx, v)}>{v}</td>)}
                <td className={`summary-status-cell is-${row.tone}`}>{row.status}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>
    ))}
  </div>;
}

function isCriteriaHeader(header) {
  return /^(criteria|classification|result)$/i.test(String(header || "").trim());
}

function ReportReader({ report, onSaved, canReview }) {
  const isIAClose = report.model === "iaclose-template";
  const [selectedSection, setSelectedSection] = useState(0);
  const [editing, setEditing] = useState(false);
  const [fullMode, setFullMode] = useState(false);
  const [draftTitle, setDraftTitle] = useState(report.title);
  const [draftMarkdown, setDraftMarkdown] = useState(report.content_markdown);
  const [draftSections, setDraftSections] = useState(() => toDraftSections(report.content_markdown, true));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveNotice, setSaveNotice] = useState("");

  const savedSections = useMemo(() => reportSections(report.content_markdown), [report.content_markdown]);
  const baselineSectionMarkdown = useMemo(() => {
    return rebuildMarkdown(savedSections.map(sec => ({ ...sec, body: serializeSectionItems(parseSectionItems(sec.body)) })));
  }, [savedSections]);

  useEffect(() => {
    setEditing(false);
    setFullMode(false);
    setSaveError("");
    setSaveNotice("");
  }, [report.id]);

  useEffect(() => {
    setDraftTitle(report.title);
    setDraftMarkdown(report.content_markdown);
    setDraftSections(toDraftSections(report.content_markdown, true));
  }, [report.id, report.title, report.content_markdown]);

  const sections = editing ? (fullMode ? reportSections(draftMarkdown) : draftSections) : savedSections;
  const safeIndex = Math.min(selectedSection, Math.max(0, sections.length - 1));
  const section = sections[safeIndex] || { title: "Overview", body: "", lines: [], items: [] };
  const isIssued = report.review_status === "Issued";
  async function changeStatus(reviewStatus) {
    setSaving(true);
    setSaveError("");
    setSaveNotice("");
    try {
      const result = await readResponse(await fetch("/api/audit/documents/" + report.id, {
        method: "PATCH", headers: {"Content-Type":"application/json"}, body: JSON.stringify({reviewStatus})
      }));
      onSaved(result.document);
      setSaveNotice("Report " + reviewStatus.toLowerCase() + ".");
    } catch (error) { setSaveError(error.message); }
    finally { setSaving(false); }
  }
  const currentMarkdown = useMemo(() => {
    if (!editing) return report.content_markdown;
    if (fullMode) return draftMarkdown;
    return rebuildMarkdown(draftSections.map(sec => ({
      ...sec,
      body: serializeSectionItems(sec.items || parseSectionItems(sec.body))
    })));
  }, [editing, fullMode, report.content_markdown, draftMarkdown, draftSections]);
  const baselineMarkdown = !editing || fullMode ? report.content_markdown : baselineSectionMarkdown;
  const dirty = editing && (draftTitle !== report.title || currentMarkdown !== baselineMarkdown);
  const blocks = parseContentBlocks(section.lines);
  const summaryOverview = useMemo(
    () => (/summary/i.test(section.title || "") ? parseSummaryDashboard(section.lines || []) : null),
    [section.title, section.lines]
  );

  function startEditing() {
    setDraftTitle(report.title);
    setDraftMarkdown(report.content_markdown);
    setDraftSections(toDraftSections(report.content_markdown, true));
    setFullMode(false);
    setSaveError("");
    setSaveNotice("");
    setEditing(true);
  }

  function toggleFullMode() {
    if (fullMode) {
      setDraftSections(toDraftSections(draftMarkdown, true));
      setFullMode(false);
    } else {
      const serialized = rebuildMarkdown(draftSections.map(sec => ({ ...sec, body: serializeSectionItems(sec.items || parseSectionItems(sec.body)) })));
      setDraftMarkdown(serialized);
      setFullMode(true);
    }
  }

  function updateSection(field, value) {
    setDraftSections(current => current.map((sec, idx) => (
      idx === safeIndex ? { ...sec, [field]: value, ...(field === "title" ? { explicitHeading: true } : {}) } : sec
    )));
  }

  function updateSectionItems(updater) {
    setDraftSections(current => current.map((sec, idx) => {
      if (idx !== safeIndex) return sec;
      const prevItems = sec.items || parseSectionItems(sec.body);
      const nextItems = updater(prevItems);
      return { ...sec, items: nextItems };
    }));
  }

  async function saveEdits() {
    const contentMarkdown = currentMarkdown.trim();
    if (!contentMarkdown) return;
    setSaving(true);
    setSaveError("");
    setSaveNotice("");
    try {
      const { document } = await readResponse(await fetch(`/api/audit/documents/${report.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: draftTitle.trim() || report.title, contentMarkdown })
      }));
      onSaved(document);
      setEditing(false);
      setFullMode(false);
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
    setDraftSections(toDraftSections(report.content_markdown, true));
    setEditing(false);
    setFullMode(false);
    setSaveError("");
  }

  const toggleButtonLabel = fullMode ? "Edit fields" : "Edit Markdown";
  const sectionItems = section.items || parseSectionItems(section.body);
  const hasBulletList = sectionItems.some(item => item.kind === "line" && item.bullet);

  return <article className="panel report-reader">
    <header className="report-reader-header">
      <div>
        <h3>{editing ? draftTitle || report.title : report.title}</h3>
        <time>{new Date(report.created_at.replace(" ", "T") + "Z").toLocaleString()} · {report.review_status}</time>
      </div>
      <div className="report-header-actions">
        {canReview && !isIssued && !editing && !dirty && <button type="button" disabled={saving} className="primary-button"
          onClick={() => changeStatus(report.review_status === "Reviewed" ? "Issued" : "Reviewed")}>
          {report.review_status === "Reviewed" ? "Issue" : "Review"}
        </button>}
        {!isIssued && !editing && <button type="button" className="secondary-button" onClick={startEditing}>
          <Pencil size={15}/> Edit
        </button>}
        {editing && <>
          <button type="button" className="secondary-button" disabled={saving} onClick={toggleFullMode}>
            {toggleButtonLabel}
          </button>
          <button type="button" className="secondary-button" disabled={saving} onClick={cancelEdits}>
            <X size={15}/> Cancel
          </button>
          <button type="button" className="primary-button" disabled={saving || !dirty || !currentMarkdown.trim()} onClick={saveEdits}>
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
          {String(title || "").trim() || "(Untitled section)"}
        </button>)}
      </nav>
      <section className="report-section-content" aria-labelledby="report-section-title">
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
              <label className="audit-field">{isIAClose ? "Slide heading" : "Section heading"}
                <input value={section.title} maxLength={200} disabled={saving} onChange={event => updateSection("title", event.target.value)}/>
              </label>
              <div className="iaclose-field-list">
                {summaryOverview && <SummaryDashboardTables overview={summaryOverview} readOnlyHint />}
                {sectionItems.map((item, itemIdx) => {
                  if (isReadOnlySummaryItem(section.title, item)) return null;
                  if (item.kind === "kv") {
                    const longField = isLongIACloseField(item);
                    return <label className="audit-field iaclose-item-field" key={itemIdx}>
                      {item.label}
                      {longField ? (
                        <textarea
                          rows={3}
                          disabled={saving}
                          value={item.value}
                          onChange={event => updateSectionItems(items => items.map((entry, i) => (i === itemIdx ? { ...entry, value: event.target.value } : entry)))}
                        />
                      ) : (
                        <input
                          disabled={saving}
                          value={item.value}
                          onChange={event => updateSectionItems(items => items.map((entry, i) => (i === itemIdx ? { ...entry, value: event.target.value } : entry)))}
                        />
                      )}
                    </label>;
                  }
                  if (item.kind === "table") {
                    return <div className="iaclose-table-editor" key={itemIdx}>
                      {item.rows.map((row, rIdx) => <div className="iaclose-table-row-card" key={rIdx}>
                        <div className="iaclose-table-row-head">
                          <span>Row {rIdx + 1}</span>
                          <button type="button" className="secondary-button iaclose-remove-btn" disabled={saving} onClick={() => updateSectionItems(items => items.map((entry, i) => (
                            i === itemIdx ? { ...entry, rows: entry.rows.filter((_, rowIndex) => rowIndex !== rIdx) } : entry
                          )))}>
                            <Trash2 size={13}/> Remove row
                          </button>
                        </div>
                        <div className="iaclose-table-row-fields">
                          {item.headers.map((header, cIdx) => {
                            const cellVal = row?.[cIdx] ?? "";
                            if (isCriteriaHeader(header)) {
                              const standardChoices = ["Major", "Minor", "OFI", "CONFORMITY", "Minor NC", "Major NC", "—"];
                              const choices = cellVal && !standardChoices.includes(cellVal) ? [cellVal, ...standardChoices] : standardChoices;
                              return <label className="audit-field" key={cIdx}>{header}
                                <select disabled={saving} value={cellVal} onChange={event => updateSectionItems(items => items.map((entry, i) => {
                                  if (i !== itemIdx) return entry;
                                  const nextRows = entry.rows.map((r, ri) => ri === rIdx ? entry.headers.map((_, ci) => ci === cIdx ? event.target.value : (r?.[ci] ?? "")) : r);
                                  return { ...entry, rows: nextRows };
                                }))}>
                                  {choices.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                                </select>
                              </label>;
                            }
                            const wideCell = cIdx === item.headers.length - 1 || cellVal.length > 80 || /finding|description|impact|evidence/i.test(header);
                            return <label className={`audit-field ${wideCell ? "iaclose-wide-cell" : ""}`} key={cIdx}>{header}
                              {wideCell ? (
                                <textarea rows={3} disabled={saving} value={cellVal} onChange={event => updateSectionItems(items => items.map((entry, i) => {
                                  if (i !== itemIdx) return entry;
                                  const nextRows = entry.rows.map((r, ri) => ri === rIdx ? entry.headers.map((_, ci) => ci === cIdx ? event.target.value : (r?.[ci] ?? "")) : r);
                                  return { ...entry, rows: nextRows };
                                }))}/>
                              ) : (
                                <input disabled={saving} value={cellVal} onChange={event => updateSectionItems(items => items.map((entry, i) => {
                                  if (i !== itemIdx) return entry;
                                  const nextRows = entry.rows.map((r, ri) => ri === rIdx ? entry.headers.map((_, ci) => ci === cIdx ? event.target.value : (r?.[ci] ?? "")) : r);
                                  return { ...entry, rows: nextRows };
                                }))}/>
                              )}
                            </label>;
                          })}
                        </div>
                      </div>)}
                      <button type="button" className="secondary-button iaclose-add-btn" disabled={saving} onClick={() => updateSectionItems(items => items.map((entry, i) => (
                        i === itemIdx ? { ...entry, rows: [...entry.rows, entry.headers.map((_, ci) => (isCriteriaHeader(entry.headers[ci]) ? "OFI" : ""))] } : entry
                      )))}>
                        <Plus size={14}/> Add row
                      </button>
                    </div>;
                  }
                  return <div className="iaclose-line-row" key={itemIdx}>
                    <label className="audit-field">{item.bullet ? `Item ${itemIdx + 1}` : `Line ${itemIdx + 1}`}
                      {String(item.text || "").length >= 85 ? (
                        <textarea rows={3} disabled={saving} value={item.text} onChange={event => updateSectionItems(items => items.map((entry, i) => (i === itemIdx ? { ...entry, text: event.target.value } : entry)))}/>
                      ) : (
                        <input disabled={saving} value={item.text} onChange={event => updateSectionItems(items => items.map((entry, i) => (i === itemIdx ? { ...entry, text: event.target.value } : entry)))}/>
                      )}
                    </label>
                    <button type="button" className="secondary-button iaclose-remove-btn" disabled={saving} title="Remove item" onClick={() => updateSectionItems(items => items.filter((_, i) => i !== itemIdx))}>
                      <Trash2 size={14}/>
                    </button>
                  </div>;
                })}
                {hasBulletList && <button type="button" className="secondary-button iaclose-add-btn" disabled={saving} onClick={() => updateSectionItems(items => [...items, { kind: "line", bullet: true, text: "" }])}>
                  <Plus size={14}/> Add item
                </button>}
              </div>
            </>}
          </div>
        ) : <>
          <h4 id="report-section-title">{section.title}</h4>
          {summaryOverview && <SummaryDashboardTables overview={summaryOverview} />}
          {blocks.map((block, bIdx) => {
            if (summaryOverview && block.kind !== "table") {
              const stripped = String(block.text || "").trim().replace(/^[-*]\s+/, "").replaceAll("**", "");
              if (/^(?:clauses results|annex a results|section a?\d+|comply|ofi|minor nc|major nc|needs review|unassessed|controls awaiting review|not applicable)\b/i.test(stripped)) {
                return null;
              }
            }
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

function ClientLogo({route}) {
  const [logo,setLogo] = useState(null);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState("");
  const url = route + "/iaclose-logo";

  useEffect(()=>{
    const controller = new AbortController();
    fetch(url,{signal:controller.signal}).then(readResponse)
      .then(data=>setLogo(data.logo))
      .catch(err=>{if (!controller.signal.aborted) setError(err.message)})
      .finally(()=>{if (!controller.signal.aborted) setBusy(false)});
    return ()=>controller.abort();
  },[url]);

  async function save(file) {
    setBusy(true);
    setError("");
    try {
      let encoded = null;
      if (file) {
        if (!["image/png","image/jpeg","image/webp"].includes(file.type) || file.size > 5*1024*1024)
          throw new Error("Choose a PNG, JPEG or WebP file up to 5 MB.");
        const image = await createImageBitmap(file);
        const scale = Math.min(1,1200/image.width,480/image.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1,Math.round(image.width*scale));
        canvas.height = Math.max(1,Math.round(image.height*scale));
        canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
        image.close();
        encoded = canvas.toDataURL("image/png").split(",")[1];
      }
      const data = await fetch(url,{
        method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({logo:encoded})
      }).then(readResponse);
      setLogo(data.logo);
    } catch(err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <div style={{display:"flex",flexWrap:"wrap",gap:16,alignItems:"center",marginBlock:16}}>
    {logo && <img alt="Client logo" src={"data:image/png;base64,"+logo}
      style={{width:136,height:60,objectFit:"contain",background:"white",borderRadius:8,padding:6}}/>}
    <label className="audit-field">Client logo · Audit Report and IACLOSE covers
      <input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" onChange={event=>{
        const file=event.target.files[0];
        event.target.value="";
        if(file) save(file);
      }}/>
      <small role="status">{busy?"Please wait…":logo?"Saved for this project's PowerPoint downloads":"PNG, JPEG or WebP · up to 5 MB"}</small>
    </label>
    {logo && <button type="button" className="secondary-button" disabled={busy} onClick={()=>save(null)}>Remove logo</button>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function IAClosePanel({ projectId, userRole, refreshKey = 0 }) {
  const [reports, setReports] = useState(null);
  const [reportId, setReportId] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const route = `/api/audit/projects/${encodeURIComponent(projectId || "")}`;

  useEffect(() => {
    setReports(null);
    setReportId(null);
    setError("");
    setNotice("");
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    const request = new AbortController();
    fetch(`${route}?scope=iaclose`, { signal: request.signal }).then(readResponse).then(data => {
      if (!request.signal.aborted) setReports((data.documents || []).filter(doc => doc.model === "iaclose-template")
        .map(doc => ({...doc, content_markdown: cleanIAClose(doc.content_markdown)})));
    }).catch(err => {
      if (!request.signal.aborted) {
        setError(err.message);
        setReports([]);
      }
    });
    return () => request.abort();
  }, [projectId, route, refreshKey]);

  async function generateIAClose() {
    if (!projectId) return;
    setGenerating(true);
    setError("");
    setNotice("");
    try {
      const { document } = await readResponse(await fetch(`${route}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentType: "iaclose" })
      }));
      setReports(current => [document, ...(current || [])]);
      setReportId(document.id);
      setNotice("IACLOSE presentation generated.");
    } catch (err) {
      setError(err.message);
    } finally {
      setGenerating(false);
    }
  }

  const selectedReport = reports?.find(report => report.id === reportId) || reports?.[0];
  return <div className="audit-workspace iaclose-workspace">
    <section className="panel project-doc-panel">
      <div className="panel-heading">
        <div>
          <h3>IACLOSE Presentation</h3>
          <p>Generate the 14-slide IACLOSE presentation from the linked Audit Checklist and project documents, edit slides, and download PowerPoint (.pptx).</p>
        </div>
        <button type="button" className="primary-button" disabled={!projectId || reports === null || generating} onClick={generateIAClose}>
          {generating ? "Generating…" : "Generate IACLOSE"}
        </button>
      </div>
      {error && <p role="alert" className="notice">{error}</p>}
      {notice && <p role="status" className="notice">{notice}</p>}
      {projectId && <ClientLogo key={projectId} route={route}/>}
      {projectId && reports === null && <p role="status">Loading IACLOSE presentations…</p>}
      {reports?.length === 0 && <p>No IACLOSE presentations generated for this project.</p>}
    </section>
    {selectedReport && <>
      {reports.length > 1 && <label className="report-version-picker">Generated IACLOSE
        <select value={selectedReport.id} onChange={event => setReportId(Number(event.target.value))}>
          {reports.map(report => <option key={report.id} value={report.id}>
            IACLOSE · {new Date(report.created_at.replace(" ", "T") + "Z").toLocaleString()} · {report.review_status}
          </option>)}
        </select>
      </label>}
      <ReportReader canReview={["admin","manager"].includes(userRole)} key={selectedReport.id} report={selectedReport} onSaved={updated => {
        setReports(current => current.map(item => item.id === updated.id ? updated : item));
      }}/>
    </>}
  </div>;
}

export default function AuditWorkspace({ initialProjectId = "", onProjectChange, userRole }) {
  const generation = useRef(null);
  const [projects, setProjects] = useState(null);
  const [projectId, setProjectId] = useState("");
  const [reports, setReports] = useState(null);
  const [reportId, setReportId] = useState(null);
  const [generating, setGenerating] = useState(null);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef(null);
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
    generation.current = request;
    setGenerating(null);
    fetch(`${route}?scope=audit_report`, { signal: request.signal }).then(readResponse).then(data => {
      if (!request.signal.aborted && data.reportJobId) void trackReport(data.reportJobId, request.signal);
      if (!request.signal.aborted) setReports(data.documents.filter(doc => doc.document_type === "audit_report" && doc.model !== "iaclose-template"));
    }).catch(err => {
      if (!request.signal.aborted) {
        setError(err.message);
        setReports([]);
      }
    });
    return () => request.abort();
  }, [projectId, route]);

  async function generateReport() {
    const signal = generation.current.signal;
    setGenerating("audit_report");
    setError("");
    setNotice("");
    try {
      const data = await readResponse(await fetch(route + "/documents", {
        method: "POST", signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentType: "audit_report", background: true })
      }));
      if (data.jobId) await trackReport(data.jobId, signal);
      else if (!signal.aborted) showReport(data);
    } catch (err) {
      if (!signal.aborted) setError(err.message);
    } finally {
      if (!signal.aborted) setGenerating(null);
    }
  }

  function showReport({document, warning}) {
    setReports(current => [document, ...(current || []).filter(item => item.id !== document.id)]);
    setReportId(document.id);
    setNotice(warning || "Audit report generated.");
  }

  async function trackReport(id, signal) {
    setGenerating("audit_report");
    setNotice("Generating report in the background. You can leave this page and return later.");
    let retries = 0;
    try {
      while (!signal.aborted) {
        await new Promise(resolve => setTimeout(resolve, 4000));
        if (signal.aborted) return;
        const response = await fetch(route + "/report-jobs/" + encodeURIComponent(id), {signal, cache:"no-store"})
          .catch(err => { if (signal.aborted) throw err; return null; });
        if (!response || [502,503,504,530].includes(response.status)) {
          if (++retries <= 5) continue;
          throw new Error("Connection lost. Refresh to check the report before generating again.");
        }
        retries = 0;
        const data = await readResponse(response);
        if (data.status === "done" && !signal.aborted) return showReport(data);
      }
    } catch (err) {
      if (!signal.aborted) { setNotice(""); setError(err.message); }
    } finally {
      if (!signal.aborted) setGenerating(null);
    }
  }

  async function importReport(file) {
    if (!file || !projectId) return;
    if (!/\.(docx|md|txt)$/i.test(file.name)) {
      setError("Upload a .docx, .md, or .txt Audit Report file.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError("Audit Report import files must be 25 MB or smaller.");
      return;
    }
    setImporting(true);
    setError("");
    setNotice("");
    try {
      let bodyPayload;
      if (/\.docx$/i.test(file.name)) {
        const { default: JSZip } = await import("jszip");
        const zip = await JSZip.loadAsync(file);
        const docFile = zip.file("word/document.xml");
        if (!docFile) throw new Error("The uploaded .docx file does not contain word/document.xml.");
        const documentXml = await docFile.async("string");
        bodyPayload = { filename: file.name, documentXml };
      } else {
        const fileBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || "").replace(/^data:.*?;base64,/, ""));
          reader.onerror = () => reject(new Error("Could not read the selected file."));
          reader.readAsDataURL(file);
        });
        bodyPayload = { filename: file.name, fileBase64 };
      }
      const { document } = await readResponse(await fetch(`${route}/documents/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload)
      }));
      setReports(current => [document, ...(current || [])]);
      setReportId(document.id);
      setNotice(`Imported "${file.name}".`);
    } catch (err) {
      setError(err.message);
    } finally {
      setImporting(false);
    }
  }

  const selectedReport = reports?.find(report => report.id === reportId) || reports?.[0];
  return <section className="module-page audit-workspace">
    <div className="module-heading"><span className="module-icon mint"><FileText size={24}/></span><div><h2>Audit Report</h2><p>Generate an audit report from the linked checklist and project documents.</p></div></div>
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
        <input
          ref={importInputRef}
          type="file"
          hidden
          accept=".docx,.md,.txt,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/markdown,text/plain"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) importReport(file);
          }}
        />
        <button type="button" className="secondary-button" disabled={reports === null || Boolean(generating) || importing} onClick={() => importInputRef.current?.click()}>
          <Upload size={15}/> {importing ? "Importing…" : "Import Audit Report"}
        </button>
        <button type="button" className="primary-button" disabled={reports === null || Boolean(generating) || importing} onClick={generateReport}>
          {generating === "audit_report" ? "Generating…" : "Generate Audit Report"}
        </button>
      </div>
    </div>}
    {projects === null && <p role="status">Loading projects…</p>}
    {projects?.length === 0 && !error && <p>No accessible projects.</p>}
    {projectId && <ClientLogo key={projectId} route={route}/>}
    {projectId && reports === null && <p role="status">Loading reports…</p>}
    {reports?.length === 0 && <p>No reports generated for this project.</p>}
    {selectedReport && <>
      {reports.length > 1 && <label className="report-version-picker">Generated document
        <select value={selectedReport.id} onChange={event => setReportId(Number(event.target.value))}>
          {reports.map(report => <option key={report.id} value={report.id}>
            {report.model?.startsWith("imported") ? `Imported · ${report.title}` : "Audit Report"} · {new Date(report.created_at.replace(" ", "T") + "Z").toLocaleString()} · {report.review_status}
          </option>)}
        </select>
      </label>}
      <ReportReader canReview={["admin","manager"].includes(userRole)} key={selectedReport.id} report={selectedReport} onSaved={updated => {
        setReports(current => current.map(item => item.id === updated.id ? updated : item));
      }}/>
    </>}
  </section>;
}
