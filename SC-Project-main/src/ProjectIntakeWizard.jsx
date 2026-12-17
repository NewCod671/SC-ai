import { ModalFrame } from "./AppDialog.jsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Clock, FileSpreadsheet, FileText, LoaderCircle, Plus, RefreshCw, Sparkles, Upload, X } from "lucide-react";

import { manloadProgressStages, readManloadProgress } from "../shared/manload-progress.js";

async function fileToBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

async function readResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (HTTP ${response.status}).`);
    error.aiUsage = data.aiUsage;
    throw error;
  }
  return data;
}

function durationLabel(ms) {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

const tokenNumber = new Intl.NumberFormat("en");

const estimateMethod = {
  "activity-review": "Colab AI compared Scope/TOR with each reference activity. Adjustments need a quote from the scope. Other activities keep their reference effort.",
  rules: "The activity review was unavailable. This provisional estimate uses the reference plan, department count, headcount and selected project size."
};

function ManloadReview({ review }) {
  const { scope, effort, phases, team, activities = [], reviewItems = [], rejectedAdjustments = 0 } = review;
  const scopeFacts = [
    scope.departments != null ? `${scope.departments} departments` : null,
    scope.headcount != null ? `${scope.headcount} people` : null,
    scope.storage,
    scope.thirdParties?.length ? scope.thirdParties.join(", ") : null
  ].filter(Boolean);

  return <section className="manload-result-details" aria-label="Manload estimate and team explanation">
    <details className="manload-result-disclosure">
      <summary>Why this estimate?</summary>
      <div className="manload-result-review">
        <p>{estimateMethod[scope.method]}</p>
        {scopeFacts.length > 0 && <p><strong>Scope used</strong> · {scopeFacts.join(" · ")}</p>}
        <p><strong>{tokenNumber.format(effort.total)} Man-days</strong> from {tokenNumber.format(effort.reference)} reference Man-days. {scope.method === "activity-review" ? "Changed activity totals are rounded to the nearest half day before being split across the team." : `Baseline factor ×${Number((scope.baselineFactor ?? 1).toFixed(3))}.`}</p>
        <details>
          <summary>Effort by phase</summary>
          <div className="manload-result-table"><table>
            <thead><tr><th>Phase</th><th>Reference MD</th><th>Planned MD</th></tr></thead>
            <tbody>{phases.map(phase=><tr key={phase.name}>
              <td>{phase.name}</td><td>{tokenNumber.format(phase.referenceDays)}</td><td>{tokenNumber.format(phase.plannedDays)}</td>
            </tr>)}</tbody>
          </table></div>
        </details>
        {scope.method === "activity-review" && (activities.length > 0 ? <details open>
          <summary>{activities.length} proposed activity adjustments</summary>
          <ul className="manload-result-changes">{activities.map(item=><li key={item.code}>
            <strong>{item.code} · {item.name}</strong>
            <span>{tokenNumber.format(item.referenceDays)} → {tokenNumber.format(item.plannedDays)} MD · ×{item.factor}</span>
            <p>{item.reason}</p>
            <blockquote>{item.quote}</blockquote>
          </li>)}</ul>
        </details> : <p>No activity adjustment passed the evidence checks. Review scope differences before approving the reference estimate.</p>)}
        {reviewItems.length > 0 && <details open>
          <summary>{reviewItems.length} scope items to estimate or confirm separately</summary>
          <p>These items are excluded from the Man-day total until reviewed.</p>
          <ul className="manload-result-changes">{reviewItems.map((item,index)=><li key={index}>
            <p>{item.reason}</p><blockquote>{item.quote}</blockquote>
          </li>)}</ul>
        </details>}
        {rejectedAdjustments > 0 && <p>{rejectedAdjustments} suggestions could not be used because the reference code, scope quote or proposed adjustment could not be verified, or the activity had conflicting suggestions.</p>}
      </div>
    </details>
    <details className="manload-result-disclosure">
      <summary>Why this team?</summary>
      <div className="manload-result-review">
        <ul className="manload-result-team">{team.map(member=><li key={member.position}>
          <div><strong>{member.name || "Unassigned"}</strong><small>{member.role || "Open team slot"} · {tokenNumber.format(member.manDays)} planned MD</small></div>
          <p>{member.reason}</p>
        </li>)}</ul>
        <p>Review people, roles and effort in Manload before finalizing.</p>
      </div>
    </details>
  </section>;
}

function buildWorkbookSource(parsed) {
  const onsite = parsed.sheets?.onsite || {};
  const offsite = parsed.sheets?.offsite || {};
  const phases = (onsite.sections || []).map(section => `${section.name.trim()} (${section.durationDays} days)\n${(section.tasks || []).map(task => `${task.code}: ${task.description}`).join("\n")}`).join("\n\n");
  const scopes = [onsite.scope, offsite.scope].filter(Boolean).join("\n");
  const normalizedScope = scopes
    .replace(/\b(\d+)\s*ppl\b/gi, "$1 people")
    .replace(/^\s*-\s*COMMS:\s*EN\s*$/gim, "Communications are in English")
    .replace(/^\s*-\s*DOC:\s*EN\s*$/gim, "Documents are in English");
  const duration = (onsite.sections || []).reduce((sum, section) => sum + Number(section.durationDays || 0), 0);
  const tasks = (onsite.sections || []).flatMap(section => section.tasks || []);
  const mandays = tasks.reduce((sum, task) => sum + Object.values(task.allocations || {}).reduce((n, allocation) => n + Number(allocation.offsiteDays || 0) + Number(allocation.onsiteDays || 0), 0), 0);
  return [
    `Customer name: ${parsed.projectIdentity?.customer || ""}`,
    `Project code: ${parsed.projectIdentity?.projectCode || ""}`,
    `Project name: ${parsed.projectIdentity?.projectName || ""}`,
    `Service name: ${parsed.header?.serviceName || ""}`,
    "Certification type: First certification",
    `Scope of work:\n${normalizedScope}`,
    `Project phases and activities:\n${phases}`,
    `Reference Manload: ${duration} planned phase days and ${mandays} allocated Man-days. These are imported source-plan values, not AI estimates.`,
  ].filter(Boolean).join("\n\n").slice(0, 20_000);
}

function displayFacts(facts) {
  const rows = [];
  for (const [section, fields] of Object.entries(facts || {})) {
    if (["evidence", "missing"].includes(section) || !fields || typeof fields !== "object") continue;
    for (const [key, value] of Object.entries(fields)) {
      if (value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
      rows.push({ key: `${section}.${key}`, value: Array.isArray(value) ? value.join(", ") : String(value) });
    }
  }
  return rows;
}

export default function ProjectIntakeWizard({ onClose, onSave, onComplete, allowedPages = [] }) {
  const [customerName, setCustomerName] = useState("");
  const [projectCode, setProjectCode] = useState("");
  const [serviceName, setServiceName] = useState("ISO/IEC 27001:2022 Implement and Certification");
  const [organizationType, setOrganizationType] = useState("private");
  const [projectSize, setProjectSize] = useState("M");
  const [scopeOfWork, setScopeOfWork] = useState("");
  const [torFile, setTorFile] = useState(null);
  const torInputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [project, setProject] = useState(null);
  const [preview, setPreview] = useState(null);
  const [extraction, setExtraction] = useState(null);
  const [manloadResult, setManloadResult] = useState(null);
  const [generationStarted, setGenerationStarted] = useState(null);
  const [generationElapsed, setGenerationElapsed] = useState(0);
  const [generationStage, setGenerationStage] = useState("prepare");
  const activeStageIndex = manloadProgressStages.findIndex(([id])=>id===generationStage);
  const [generationMetrics, setGenerationMetrics] = useState(null);
  useEffect(() => {
    if (generationStarted === null) return;
    const timer = window.setInterval(() => setGenerationElapsed(performance.now() - generationStarted), 250);
    return () => window.clearInterval(timer);
  }, [generationStarted]);
  const canImportManload = allowedPages.includes("Manload");
  const facts = useMemo(() => displayFacts(extraction?.facts), [extraction]);

  const generateManload = async created => {
    const torContext = String(created.torExtractedText || "").trim();
    const scopeContext = scopeOfWork.trim();
    const source = torContext
      ? `${scopeContext.slice(0, Math.min(scopeContext.length, 12000))}\n\nExtracted TOR content:\n${torContext.slice(0, Math.max(0, 19980 - Math.min(scopeContext.length, 12000)))}`.slice(0, 20000)
      : scopeContext.slice(0, 20000);
    if (!source.trim()) throw new Error("The TOR was saved, but no readable text was extracted. Add a manual Scope of Work summary below, then retry Manload generation.");
    const response = await fetch(`/api/planning/projects/${encodeURIComponent(created.id)}/manload/generate`, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
      body: JSON.stringify({ sowText: source, customerName: customerName.trim(), projectCode: projectCode.trim(), serviceName, scopeOfWork: scopeContext, confirmLocalAIProcessing: true })
    });
    const result = response.ok && response.headers.get("Content-Type")?.includes("application/x-ndjson")
      ? await readManloadProgress(response, setGenerationStage)
      : await readResponse(response);
    if (!result.phaseCount || !result.sectionCount || !result.totalDurationDays || !result.totalManDays) {
      throw new Error("Manload generation returned incomplete worksheet data. Review the Scope of Work and retry generation before opening the project.");
    }
    setManloadResult(result);
    setNotice("");
    setError("");
    return result;
  };

  const submit = async event => {
    event.preventDefault();
    if (busy || !customerName.trim() || !projectCode.trim() || (!scopeOfWork.trim() && !torFile)) return;
    if (!canImportManload) { setError("Your account does not have Manload access, so it cannot generate the project Manload."); return; }
    if (torFile && torFile.size > 12 * 1024 * 1024) { setError("The TOR file must be 12 MB or smaller."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const payload = { customerName: customerName.trim(), projectCode: projectCode.trim(), serviceName, organizationType, projectSize, scopeOfWork: scopeOfWork.trim(), stage: "Manload" };
      if (torFile) { payload.torFilename = torFile.name; payload.torFileBase64 = await fileToBase64(torFile); }
      const created = await onSave(payload);
      setProject(created);
      setNotice("Project created. Review the saved scope, then generate its Manload.");
    } catch (err) {
      setError(err.message || "Could not complete project intake.");
    } finally { setBusy(false); }
  };

  const retryGeneration = async () => {
    if (!project || busy) return;
    const started = performance.now();
    let aiUsage;
    setBusy(true); setError(""); setNotice("");
    setGenerationMetrics(null); setGenerationElapsed(0); setGenerationStage("prepare"); setGenerationStarted(started);
    try { aiUsage = (await generateManload(project)).aiUsage; }
    catch (err) {
      aiUsage = err.aiUsage;
      setError(err.message || "Manload generation failed. Please retry.");
    } finally {
      setGenerationMetrics({ elapsedMs: performance.now() - started, aiUsage });
      setGenerationStarted(null); setBusy(false);
    }
  };

  const finish = () => { if (project) onComplete?.(project); };
  const hasResult = Boolean(project);
  return <ModalFrame className="project-intake-modal" labelledBy="project-intake-title" onClose={onClose} busy={busy}>
      <div className="modal-heading"><div><small>SC WORKSPACE · PROJECT INTAKE</small><h2 id="project-intake-title">{hasResult ? manloadResult ? (manloadResult.review?.scope?.method==="activity-review"?"Manload generated":"Provisional Manload") : "Review project & generate Manload" : "Create new project"}</h2><p>{hasResult ? `${project.name} · ${project.project_code || project.id}` : "Enter the engagement details and Scope of Work. Generate the Manload after creating the project."}</p></div><button className="icon-button" type="button" onClick={onClose} disabled={busy}><X size={17}/></button></div>
      {error && <div className="auth-error project-intake-alert"><AlertCircle size={15}/><span>{error}</span></div>}
      {notice && <div className="project-intake-success"><CheckCircle2 size={15}/><span>{notice}</span></div>}
      {!hasResult ? <form onSubmit={submit}>
        <div className="project-intake-grid">
          <label className="field">Customer Name<input required autoFocus maxLength={160} value={customerName} onChange={event => setCustomerName(event.target.value)} placeholder="Enter customer / organization name"/></label>
          <label className="field">Project Code<input required maxLength={80} value={projectCode} onChange={event => setProjectCode(event.target.value)} placeholder="e.g. SC2026-001"/></label>
          <label className="field">Service Name<select required value={serviceName} onChange={event => setServiceName(event.target.value)}><option value="ISO/IEC 27001:2022 Implement and Certification">ISO/IEC 27001:2022 Implement and Certification</option><option>ISO/IEC 27001:2022 Surveillance</option><option>ISO/IEC 27001:2022 Recertification</option></select></label>
          <label className="field">Project Size<select value={projectSize} onChange={event => setProjectSize(event.target.value)}><option value="S">S · Small</option><option value="M">M · Medium</option><option value="L">L · Large</option></select></label>
          <label className="field">Organization Type<select required value={organizationType} onChange={event => { setOrganizationType(event.target.value); if (event.target.value !== "government") setTorFile(null); }}><option value="private">Private Sector</option><option value="government">Government</option></select></label>
        </div>
        <div className="project-intake-source">
          <div className="project-intake-source-heading"><FileText size={17}/><div><b>Scope of Work</b><small>Enter the agreed project scope. You will review it before generating the Manload.</small></div></div>
          <label className="field">Scope of Work<textarea required={!torFile} rows={6} maxLength={20000} value={scopeOfWork} onChange={event => setScopeOfWork(event.target.value)} placeholder="Describe the project scope, number of departments and users, locations, systems, deliverables, exclusions, and any known constraints..."/></label>
        </div>
        {organizationType === "government" && <div className="project-intake-source project-intake-tor">
          <div className="project-intake-source-heading"><FileText size={17}/><div><b>Terms of Reference (TOR)</b><small>Attach the government TOR document. PDF or DOCX, maximum 12 MB.</small></div></div>
          <label className="field">TOR File<input ref={torInputRef} type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={event => setTorFile(event.target.files?.[0] || null)}/></label>
          {torFile && <div className="project-intake-file"><FileText size={14}/><span>{torFile.name}</span><button type="button" onClick={() => { setTorFile(null); if (torInputRef.current) torInputRef.current.value = ""; }} aria-label="Remove TOR"><X size={13}/></button></div>}
        </div>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="primary-button action-positive" disabled={busy || !customerName.trim() || !projectCode.trim() || (!scopeOfWork.trim() && !torFile)}>{busy ? <><LoaderCircle size={15} className="project-intake-spin"/> Creating project...</> : <><Plus size={15}/> Create project</>}</button></div>
      </form> : <div className="project-intake-review">
        {!manloadResult && generationStarted === null && <div className="project-intake-source project-intake-project-review"><div className="project-intake-source-heading"><CheckCircle2 size={17}/><div><b>Project created · review before Manload</b><small>Project details and Scope of Work are saved. Check the scope, then start Manload generation.</small></div></div><div className="project-intake-review-facts"><span><small>Customer</small><b>{project.client || customerName}</b></span><span><small>Project Code</small><b>{project.project_code || projectCode}</b></span><span><small>Service</small><b>{project.service_name || serviceName}</b></span><span><small>Project Size</small><b>{project.project_size || projectSize}</b></span></div><label className="field project-intake-review-scope">Scope of Work<textarea rows={4} maxLength={20000} value={scopeOfWork} onChange={event => setScopeOfWork(event.target.value)} placeholder={project.torExtractedText?.trim() ? "Optional manual scope notes to combine with the extracted TOR..." : "No readable text was extracted from the TOR. Enter a manual Scope of Work summary here, then click Generate Manload..."} /></label></div>}
        {project.tor_source_filename && <div className="project-intake-source project-intake-tor-review"><div className="project-intake-source-heading"><FileText size={17}/><div><b>TOR extraction status</b><small>{project.tor_source_filename} · {project.torExtraction?.method || "document-text"}</small></div></div><div className="project-intake-tor-meta"><span>{project.torExtraction?.status === "ocr_review_required" ? "OCR completed · review required" : ["text_extracted","not_needed"].includes(project.torExtraction?.status) ? "Text extracted" : "Manual review required"}</span><span>{project.torExtraction?.pageCount || "?"} pages</span><span>{project.torExtraction?.characterCount || 0} extracted characters</span>{project.torExtraction?.includedPages?.length > 0 && <span>Selected pages: {project.torExtraction.includedPages.join(", ")}</span>}</div>{project.torExtraction?.warning && <small className="project-intake-tor-warning">{project.torExtraction.warning}</small>}{project.torExtractedText && <details className="project-intake-tor-text"><summary>Review extracted TOR text</summary><pre>{project.torExtractedText}</pre></details>}</div>}
        {generationStarted !== null && <section className="manload-live-progress" aria-label="Manload progress">
          <header>
            <strong role="status">{manloadProgressStages[activeStageIndex]?.[1] || "Generating Manload"}</strong>
            <span><Clock size={14}/> {durationLabel(generationElapsed)}</span>
          </header>
          <ol>{manloadProgressStages.map(([id,label],index)=><li key={id} aria-current={index===activeStageIndex?"step":undefined}>
            {index<activeStageIndex ? <CheckCircle2 size={15} aria-label="Done"/> : index===activeStageIndex
              ? <LoaderCircle size={15} className="project-intake-spin" aria-hidden="true"/> : <span className="manload-progress-dot" aria-label="Pending"/>}
            <span>{label}</span>
          </li>)}</ol>
          <small>Token totals appear when the model calls finish.</small>
        </section>}
        {generationMetrics && <div className="project-intake-ai-metrics">
          <span><Clock size={14}/> Total time <strong>{durationLabel(generationMetrics.elapsedMs)}</strong></span>
          {generationMetrics.aiUsage?.calls > 0 && <span>Time waiting for AI <strong>{durationLabel(generationMetrics.aiUsage.durationMs)}</strong></span>}
          {generationMetrics.aiUsage?.totalTokens != null ? <>
            <span>Tokens reported <strong>{tokenNumber.format(generationMetrics.aiUsage.totalTokens)}</strong></span>
            <small>{tokenNumber.format(generationMetrics.aiUsage.inputTokens)} input · {tokenNumber.format(generationMetrics.aiUsage.outputTokens)} output{generationMetrics.aiUsage.reportedCalls < generationMetrics.aiUsage.calls && ` · Partial count (${generationMetrics.aiUsage.reportedCalls}/${generationMetrics.aiUsage.calls} AI calls)`}</small>
          </> : <small>Token usage unavailable.</small>}
        </div>}
        {manloadResult && <div className="project-intake-import-summary">
          <b><CheckCircle2 size={14}/> {manloadResult.review?.scope?.method==="activity-review"?"AI-reviewed Manload saved · verify the estimate":"Provisional estimate saved · AI activity review unavailable. Verify effort before finalizing."}</b>
          <div>
            <span>{manloadResult.sectionCount} phase groups</span>
            <span>{manloadResult.phaseCount} activities</span>
            <span>{manloadResult.totalDurationDays} phase-duration days</span>
            {manloadResult.review ? <>
              <span>{manloadResult.review.effort.total} Man-days total</span>
              <span>{manloadResult.review.effort.onsite} onsite · {manloadResult.review.effort.offsite} offsite</span>
            </> : <span>{manloadResult.totalManDays} reference-based Man-days</span>}
          </div>
          <small>{manloadResult.customer} · {manloadResult.projectCode} · {manloadResult.serviceName}</small>
          <small>{manloadResult.assignedTeamSlots ?? manloadResult.planning?.team?.filter(member => member.display_name?.trim()).length ?? 0} of {manloadResult.actualTeamSlots} team slots assigned · {manloadResult.recommendedTeamSize} recommended.</small>
          {!manloadResult.review && <small>{manloadResult.aiRationale}</small>}
          {manloadResult.scopeWarnings?.length > 0 && <div className="project-intake-scope-warnings"><b>Additional TOR scope requires review</b>{manloadResult.scopeWarnings.map((warning,index)=><small key={index}>{warning}</small>)}</div>}
        </div>}
        {manloadResult?.review && <ManloadReview review={manloadResult.review}/>}
        {preview && <div className="project-intake-import-summary"><b><CheckCircle2 size={14}/> Manload workbook imported</b><div><span>{preview.sheets?.onsite?.sections?.length || 0} phases</span><span>{(preview.sheets?.onsite?.sections || []).reduce((sum, section) => sum + (section.tasks || []).length, 0)} activities</span><span>{preview.team?.filter(member => member.name).length || 0} named team members</span></div><small>{preview.projectIdentity?.projectCode || "Project code not supplied"} · {preview.header?.serviceName || "Service name not supplied"}</small></div>}
        {extraction && <>
          <div className="project-intake-section-title"><Sparkles size={16}/> Extracted facts <span>{extraction.model || "Colab model"}</span></div>
          {extraction.warning && <div className="project-intake-alert"><AlertCircle size={15}/><span>{extraction.warning}</span></div>}
          <div className="project-intake-facts">{facts.map(item => <div key={item.key}><small>{item.key.replaceAll("_", " ")}</small><b>{item.value}</b></div>)}{facts.length === 0 && <div className="project-intake-empty">No facts were extracted. Check the source text and try again.</div>}</div>
          <div className="project-intake-section-title">Evidence quotes <span>{Object.keys(extraction.facts?.evidence || {}).length} grounded fields</span></div>
          <div className="project-intake-evidence">{Object.entries(extraction.facts?.evidence || {}).map(([key, item]) => <div key={key}><b>{key}</b><q>{item.quote}</q></div>)}</div>
          <div className="project-intake-section-title">Missing information <span>{extraction.facts?.missing?.length || 0} questions</span></div>
          <div className="project-intake-missing">{(extraction.facts?.missing || []).map((item, index) => <div key={`${item.field}-${index}`}><b>{item.field}</b><span>{item.question}</span></div>)}</div>
          <p className="project-intake-footnote">These are AI suggestions, not approved project facts. Review and confirm them before using them in client-facing documents. Existing Manload values remain the source of truth.</p>
        </>}
        <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose} disabled={busy}>Close</button>{error&&!manloadResult&&<button type="button" className="secondary-button" onClick={finish}>Open Manload to import</button>}{manloadResult ? <button type="button" className="primary-button action-positive" onClick={finish}><ArrowRight size={15}/> Open Manload workspace</button> : <button type="button" className="primary-button action-positive" onClick={retryGeneration} disabled={busy}>{busy ? <><LoaderCircle size={15} className="project-intake-spin"/> Generating Manload...</> : <><Sparkles size={15}/> Generate Manload</>}</button>}</div>
      </div>}
  </ModalFrame>;
}
