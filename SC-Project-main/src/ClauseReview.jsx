import { toAuditNotes } from "./clause-answers.mjs";
import { applyMarkdownKeyEdit, renderMarkdownToSafeHtml } from "./markdown-note.mjs";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Paperclip, Search, Trash2 } from "lucide-react";

function formatBytes(bytes) {
  const size = Number(bytes || 0);
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ClauseReview({ controls, draft, busy, run, runIsCurrent, revision, processingMode, savedAnswers, evidence = [], onUploadEvidence, onDeleteEvidence, evidenceDownloadUrl, onAnswer, onReviewNote }) {
  const [selected, setSelected] = useState("");
  const [reviews, setReviews] = useState({});
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [markdownMode, setMarkdownMode] = useState(true);
  const [editing, setEditing] = useState(false);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);
  const [deletingEvidenceId, setDeletingEvidenceId] = useState("");
  const [evidenceError, setEvidenceError] = useState("");
  const sidebar = useRef(null);
  const textareaRef = useRef(null);
  const evidenceInputRef = useRef(null);
  const control = controls.find(item => item.id === selected) || controls[0];
  useEffect(() => {
    const nav = sidebar.current;
    const active = nav?.querySelector('[aria-current="true"]');
    if (!active) return;
    const bounds = nav.getBoundingClientRect();
    const button = active.getBoundingClientRect();
    if (button.top < bounds.top || button.bottom > bounds.bottom) {
      nav.scrollTop += button.top - bounds.top - 8;
    }
    if (button.left < bounds.left || button.right > bounds.right) {
      nav.scrollLeft += button.left - bounds.left - 8;
    }
  }, [control?.id]);
  const index = controls.indexOf(control);
  const note = draft[control?.id]?.text || "";
  const controlEvidence = useMemo(() => evidence.filter(item => item.control_id === control?.id), [evidence, control?.id]);
  const renderedMarkdown = useMemo(() => (markdownMode ? renderMarkdownToSafeHtml(note) : ""), [markdownMode, note]);
  function openEditor() {
    if (busy) return;
    setEditing(true);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }
  function handleNoteKeyDown(event) {
    if (!markdownMode || busy || !control) return;
    const el = event.currentTarget;
    const next = applyMarkdownKeyEdit(note, el.selectionStart, el.selectionEnd, event);
    if (!next || next.text.length > 20000) return;
    event.preventDefault();
    onAnswer(control.id, next.text);
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(next.selectionStart, next.selectionEnd);
    });
  }
  const cachedReview = reviews[control?.id];
  const review = cachedReview?.note === note && cachedReview.revision === revision &&
    cachedReview.processingMode === processingMode ? cachedReview.result : null;
  const finding = run?.results?.find(item => item.control_id === control?.id);
  const savedNote = control ? toAuditNotes({ [control.id]: savedAnswers?.[control.id] || {} })[control.id].text : "";
  const historical = finding && (!runIsCurrent || note !== savedNote || (run.processing_mode || "codex") !== processingMode);
  const grade = { comply: "C", ofi: "OFI", nc_minor: "NC-Minor", nc_major: "NC-Major", needs_review: "Needs review", not_applicable: "N/A" }[finding?.audit?.category] || finding?.status || "Not assessed";
  const reviewDisagreesWithGrade = finding && !historical && grade !== "Needs review" &&
    review?.question_coverage?.some(topic => ["missing", "partial"].includes(topic.status));
  function select(id) { setSelected(id); setError(""); setEvidenceError(""); setEditing(false); }
  async function handleEvidenceFiles(event) {
    const files = event.target.files;
    if (!files?.length || !control || !onUploadEvidence) {
      event.target.value = "";
      return;
    }
    setEvidenceError("");
    setUploadingEvidence(true);
    try {
      await onUploadEvidence(control.id, files);
    } catch (failure) {
      setEvidenceError(failure.message || "Could not upload evidence file.");
    } finally {
      setUploadingEvidence(false);
      event.target.value = "";
    }
  }
  async function handleDeleteEvidence(evidenceId) {
    if (!onDeleteEvidence) return;
    setEvidenceError("");
    setDeletingEvidenceId(evidenceId);
    try {
      await onDeleteEvidence(evidenceId);
    } catch (failure) {
      setEvidenceError(failure.message || "Could not delete evidence file.");
    } finally {
      setDeletingEvidenceId("");
    }
  }
  async function check() {
    setError("");
    setChecking(true);
    setReviews(current => ({ ...current, [control.id]: undefined }));
    try {
      const result = await onReviewNote(control.id, note);
      setReviews(current => ({ ...current, [control.id]: { note, result, revision, processingMode } }));
    } catch (failure) { setError(failure.message); }
    finally { setChecking(false); }
  }
  const previous = <button className="secondary-button" disabled={busy || index <= 0} onClick={() => select(controls[index - 1].id)}><ChevronLeft size={16}/>Previous clause</button>;
  const next = <button className="primary-button" disabled={busy || index < 0 || index >= controls.length - 1} onClick={() => select(controls[index + 1].id)}>Next clause<ChevronRight size={16}/></button>;
  return <section className="clause-review" aria-label="Audit notes by clause">
    <div className="clause-navigation">
      <label className="audit-field">Clause / control<select aria-label="Select clause or control" disabled={busy} value={control?.id || ""} onChange={event => select(event.target.value)}>{controls.map(item => <option key={item.id} value={item.id}>{item.id} — {item.requirement.split("\n")[0]}</option>)}</select></label>
      <span>{controls.length ? index + 1 : 0} / {controls.length}</span>
    </div>
    <div className="clause-workspace">
      {control && <div className="clause-sidebar-frame"><nav ref={sidebar} id="clause-sidebar" className="clause-sidebar" aria-label="Jump to a clause or control">
        {controls.map(item => <button key={item.id} type="button" disabled={busy}
          aria-current={item.id === control.id ? "true" : undefined}
          title={item.requirement.split("\n")[0]}
          onClick={() => select(item.id)}>
          <strong>{item.id}</strong>
          <span>{item.requirement.split("\n")[0]}</span>
        </button>)}
      </nav></div>}
    {!control ? <p>No controls match your search.</p> : <article className="clause-detail">
      <header className="clause-title"><div><small>CLAUSE / CONTROL {control.id}</small><h3>{control.requirement.split("\n")[0]}</h3></div><span className="clause-grade">{historical ? `Previous: ${grade}` : grade}</span></header>
      <details className="clause-requirement"><summary>Standard reference</summary><p>{control.requirement}</p></details>
      <div className="clause-note-header">
        <label className="audit-field clause-note-label" htmlFor={`audit-note-${control.id}`}>Audit note</label>
        <label className="md-toggle" title="Render and type Audit Note as Markdown (.md)">
          <input
            type="checkbox"
            checked={markdownMode}
            disabled={busy}
            onChange={event => setMarkdownMode(event.target.checked)}
          />
          <span className="md-toggle-track" aria-hidden="true" />
          <span>.md</span>
        </label>
      </div>
      {!markdownMode || editing || !note.trim() ? (
        <textarea
          ref={textareaRef}
          id={`audit-note-${control.id}`}
          aria-label={`Audit note for ${control.id}`}
          className="clause-note-textarea"
          rows={12}
          maxLength={20000}
          disabled={busy}
          value={note}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onKeyDown={handleNoteKeyDown}
          onChange={event => onAnswer(control.id, event.target.value)}
          placeholder="Record short interview notes, observations, document references and any known gaps for this clause."
        />
      ) : (
        <div
          className="clause-note-preview"
          role="button"
          tabIndex={busy ? -1 : 0}
          aria-label={`Audit note for ${control.id} (Markdown preview, click to edit)`}
          onClick={event => {
            if (busy || event.target.closest("a") || window.getSelection()?.toString()) return;
            openEditor();
          }}
          onKeyDown={event => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              openEditor();
            }
          }}
        >
          <div className="md-preview-body" dangerouslySetInnerHTML={{ __html: renderedMarkdown }} />
        </div>
      )}
      <div className="note-review-actions"><button className="secondary-button" disabled={busy || !note.trim()} onClick={check}><Search size={16}/>{busy ? "Working…" : "Check with AI"}</button><span>{note.length.toLocaleString()} / 20,000 characters</span></div>
      {!note.trim() && <p className="note-review-hint">Enter an audit note to enable AI review.</p>}
      <section className="clause-evidence" aria-label="Evidence files">
        <div className="clause-evidence-header">
          <span>Evidence files <strong>({controlEvidence.length})</strong></span>
          <input
            ref={evidenceInputRef}
            type="file"
            multiple
            accept=".pdf,.png,.jpg,.jpeg,.txt,.md,.csv,.docx,.xlsx,.pptx"
            style={{ display: "none" }}
            onChange={handleEvidenceFiles}
          />
          <button
            type="button"
            className="secondary-button clause-evidence-attach"
            disabled={busy || uploadingEvidence}
            onClick={() => evidenceInputRef.current?.click()}
          >
            <Paperclip size={14} />{uploadingEvidence ? "Uploading…" : "Attach file"}
          </button>
        </div>
        {evidenceError && <p role="alert" className="clause-evidence-error">{evidenceError}</p>}
        {controlEvidence.length === 0 ? (
          <p className="clause-evidence-empty">No files attached yet · PDF, PNG, JPG, DOCX, XLSX, PPTX, TXT, MD, CSV (max 10 MB)</p>
        ) : (
          <ul className="clause-evidence-list">
            {controlEvidence.map(item => (
              <li key={item.id} className="clause-evidence-item">
                <div className="clause-evidence-meta">
                  <FileText size={14} />
                  <span className="clause-evidence-name" title={item.filename}>{item.filename}</span>
                  <span className="clause-evidence-size">{formatBytes(item.bytes)}</span>
                </div>
                <div className="clause-evidence-actions">
                  <a
                    className="evidence-icon-btn"
                    href={evidenceDownloadUrl?.(item.id)}
                    download={item.filename}
                    title={`Download ${item.filename}`}
                    aria-label={`Download ${item.filename}`}
                  >
                    <Download size={14} />
                  </a>
                  <button
                    type="button"
                    className="evidence-icon-btn danger"
                    title={`Remove ${item.filename}`}
                    aria-label={`Remove ${item.filename}`}
                    disabled={busy || uploadingEvidence || deletingEvidenceId === item.id}
                    onClick={() => handleDeleteEvidence(item.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {checking && <p role="status">Waiting for the AI review…</p>}
      {error && <p role="alert" className="notice">{error}</p>}
      {review && <MissingInformation review={review} controlId={control.id}/>}
      {finding && <div className="compliance-finding">
        {reviewDisagreesWithGrade ? <p role="status">The note check and assessment reached different conclusions. Review the missing detail against the assessment rationale.</p>
          : historical && <p>Previous assessment · Version {run.revision}. Run Assess notes for an updated grade.</p>}
        {finding.rationale?.replace(/^[ \t]*document reference[ \t]*:[ \t]*/gim, "") || "No assessment rationale available."}
      </div>}
      <nav className="clause-bottom-navigation" aria-label="Navigate between clauses">{previous}<span>{index + 1} / {controls.length}</span>{next}</nav>
    </article>}
    </div>
  </section>;
}


function MissingInformation({ review, controlId }) {
  const topics = review.question_coverage || [];
  const missing = topics.filter(topic => ["missing", "partial"].includes(topic.status));
  const unverified = topics.some(topic => topic.status === "unverified");
  return <section className="note-coverage-review" aria-label="Missing information">
    <p className="note-review-hint">Note coverage check</p>
    {!topics.length ? <p role="status">Coverage details unavailable.</p>
      : !missing.length ? (unverified
        ? <p role="status">Some AI references could not be verified. Check again to confirm coverage.</p>
        : <p className="note-no-follow-up">No missing information identified.</p>)
      : <><h4 className="note-follow-up-needed">Missing information</h4>
        <ul>{missing.map((item, index) => <li className="note-follow-up-needed" key={index}>
          {item.missing_detail || item.topic || item.question}
          {item.source_control_id && item.source_control_id !== controlId && item.quote && (
            <p className="note-related-quote">
              <span>Recorded in {item.source_control_id}: “{item.quote}”</span>{" "}
            </p>
          )}
        </li>)}</ul>
        {unverified && <p role="status">Some additional AI references could not be verified. Check again to confirm coverage.</p>}</>}
  </section>;
}
