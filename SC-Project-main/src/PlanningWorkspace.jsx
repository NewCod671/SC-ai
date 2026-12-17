import { ActionDialog, useConfirmation } from "./AppDialog.jsx";
import { proposeTimeline } from "../shared/timeline-plan.js";
import { planningTask, planningWorksheet, workingDaysBetween } from "../server/planning-data.js";
import { missingProposalFields, isProposalFieldEditable, proposalReadinessBlocker } from "../shared/proposal.js";
import { kickoffReadiness as getKickoffReadiness } from "../shared/kickoff-readiness.js";
import { kickoffScope } from "../shared/kickoff-scope.js";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowDownToLine, Check, CheckCircle2, ChevronDown, ClipboardList, Eraser, FileText, GripVertical, LoaderCircle, LockKeyhole, Pencil, Plus, RefreshCw, Save, ShieldCheck, Sparkles, Trash2, Upload, Users, X } from "lucide-react";
import { manloadWorkbookLayout, minimumManloadTeamSlots, orderManloadTeam, remapManloadDraftAllocations, mergeManloadWorksheetAllocations } from "../shared/manload.js";
import { formatProfessionalRole } from "../shared/team-profile.js";
import { projectDownloadFilename, responseFilename } from "../shared/download-filenames.js";
import "./planning-workflow.css";

const emptyPlan = {
  serviceSummary:"", plannedDurationDays:"", inScopeHeadcount:"", deliveryMode:"Hybrid", communicationsLanguage:"", documentLanguage:"",
  inScopeDepartments:"", primaryStorage:"", thirdParties:"", paymentTerms:"", assumptions:"", sourceReference:"", consultantProfile:"",
  proposalContactName:"", proposalContactRole:"", proposalContactPhone:"", proposalContactEmail:"", deliverables:"", proposalRevision:"", preparedBy:"",
  manloadDate:"",manloadCustomerName:"",manloadProjectCode:"",manloadProjectName:"",manloadServiceName:"",onsiteManloadDate:"",offsiteManloadDate:"",onsiteScope:"",offsiteScope:"",securityConsultant:"",teamGroupLabel:"Quality and Other Standard Planned MD"
};
const emptyPhase = () => ({phaseCode:"",phaseName:"",paymentTerms:"",startDate:"",endDate:"",durationDays:"0",mandays:"0",onsiteDays:"0",offsiteDays:"0",memberAllocations:{},responsibleMembers:"",id:null,clientKey:globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`,dirty:true});
const documentLabels = {manload:"Manload",proposal:"Proposal",org_chart:"Organization Chart",timeline:"Project Timeline",team_profile:"Team Profile",kickoff:"Kick-off Presentation"};
const documentExportFormats = {manload:"xlsx",proposal:"docx",org_chart:"pptx",timeline:"xlsx",team_profile:"docx",kickoff:"pptx"};
const localTodayDateInput = () => {
  const date=new Date();
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
};
const documentSets = {
  setup:["manload"],
  proposal:["proposal"],
  team_profile:["team_profile"],
  kickoff:["kickoff"]
};

async function readResponse(response) {
  const data=await response.json().catch(()=>({}));
  if(!response.ok) throw new Error(data.error||`The request could not be completed (HTTP ${response.status}).`);
  return data;
}
function readAllocations(value) { try { const parsed=typeof value==="string"?JSON.parse(value||"{}"):value;return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?mergeManloadWorksheetAllocations(parsed):{onsiteSheet:{}}; } catch { return {onsiteSheet:{}}; } }
function readProposalDraft(value) { try { const parsed=JSON.parse(String(value||""));return ["ecq-technical-proposal/v1","ecq-technical-proposal/v2"].includes(parsed?.schema)&&Array.isArray(parsed.fields)?parsed:null; } catch { return null; } }
const proposalDateFormat=new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Bangkok"});
function proposalTimestamp(value) {
  const date=new Date(String(value||"").replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/, "$1T$2Z"));
  return Number.isNaN(date.getTime())?value:proposalDateFormat.format(date);
}

function ProposalReviewFields({draft,readOnly,onChange}) {
  const [activeSection,setActiveSection]=useState(undefined);
  const isMissing=field=>missingProposalFields({fields:[field]}).length>0;
  const fieldsBySection=new Map();
  const sourceFields=[];
  for(const field of draft.fields){
    if(!isProposalFieldEditable(draft,field)){
      sourceFields.push(field);
      continue;
    }
    const section=field.section||"Proposal details";
    if(!fieldsBySection.has(section))fieldsBySection.set(section,[]);
    fieldsBySection.get(section).push(field);
  }
  if(sourceFields.length)fieldsBySection.set(null,sourceFields);
  const sections=[...fieldsBySection.keys()];
  const selectedSection=fieldsBySection.has(activeSection)?activeSection:fieldsBySection.has(null)?null:sections[0];
  const showingSource=selectedSection===null;
  const fields=fieldsBySection.get(selectedSection)||[];
  if(!sections.length)return null;

  return <div className="proposal-review-layout">
    <nav className="proposal-section-nav" aria-label="Proposal sections">
      {sections.map(section=>{
        const missing=section===null?0:fieldsBySection.get(section).filter(isMissing).length;
        return <button type="button" key={section??"source-data"} aria-pressed={section===selectedSection} onClick={()=>setActiveSection(section)}>
          <span>{section??"Project & Manload data"}</span>
          {missing>0&&<span className="proposal-missing-count" aria-label={`${missing} to confirm`}>{missing}</span>}
        </button>;
      })}
    </nav>
    <section className="proposal-section-body" aria-label={selectedSection??"Project and Manload data"}>
      <h5>{selectedSection??"Project & Manload data"}</h5>
      {showingSource?<p className="proposal-source-help">Update the saved project or Manload, then create a new draft to refresh these details.</p>:null}
      {showingSource?
        <dl className="proposal-source-fields">{fields.map(field=><div key={field.id}><dt>{field.label||field.id}</dt><dd>{field.value}</dd></div>)}</dl>:
        <div className="proposal-field-grid">{fields.map(field=>{
          const missing=isMissing(field);
          const multiline=["outputs","terms","scope"].includes(field.id)||String(field.originalValue||"").includes("\n")||String(field.originalValue||"").length>220;
          const control={
            value:missing?"":field.value,
            placeholder:missing?"To confirm":undefined,
            readOnly,
            onChange:event=>onChange(field.id,event.target.value)
          };
          return <label className={`proposal-field${multiline?" is-long":""}${missing?" needs-confirmation":""}`} key={field.id}>
            <span>{field.label||field.id}</span>
            {multiline?<textarea rows={4} {...control}/>:<input type="text" {...control}/>}
          </label>;
        })}</div>}
    </section>
  </div>;
}
function ManloadTeamSelect({ className, label, value, placeholder, disabled, onChange, children }) {
  return <div className="manload-select-wrap" title={value||placeholder}>
    <select className={className} aria-label={label} value={value} onChange={onChange} disabled={disabled}>
      <option value="">{placeholder}</option>
      {children}
    </select>
    <span className="manload-select-label" aria-hidden="true"><span>{value||placeholder}</span><ChevronDown size={13}/></span>
  </div>;
}

function allocationTotals(row,sheetKey="onsiteSheet") {
  const allocations=readAllocations(row.memberAllocations);
  const sheet=allocations[sheetKey]||{};
  const totals=Object.values(sheet).reduce((total,item)=>({mandays:total.mandays+Number(item.offsiteDays||0)+Number(item.onsiteDays||0),offsiteDays:total.offsiteDays+Number(item.offsiteDays||0),onsiteDays:total.onsiteDays+Number(item.onsiteDays||0)}),{mandays:0,offsiteDays:0,onsiteDays:0});
  const hasAnyWorksheetDays=["onsiteSheet","offsiteSheet"].some(key=>Object.values(allocations[key]||{}).some(item=>Number(item.offsiteDays||0)!==0||Number(item.onsiteDays||0)!==0));
  // Before people-day splits are entered, display the saved baseline Manday
  // instead of showing zero while the exported workbook still contains it.
  if(!hasAnyWorksheetDays)totals.mandays=Number(row.mandays||0);
  return totals;
}
function phaseColumnValue(row,column,sheetKey) {
  if(column.allocationMemberId)return String(readAllocations(row.memberAllocations)[sheetKey]?.[column.allocationMemberId]?.[column.allocationMode]??"");
  if(column.key==="mandays"||column.key==="offsiteDays"||column.key==="onsiteDays")return String(allocationTotals(row,sheetKey)[column.key]);
  return row[column.key]??"";
}
function formatManloadDay(value) { return value===""||value==null?"":Number.isFinite(Number(value))?Number(value).toFixed(1):value; }
function InputField({label,value,onChange,type="text",multiline=false,required=false,placeholder="",step,className="",maxLength}) {
  const Tag=multiline?"textarea":"input";
  return <label className={`planning-field ${className}`.trim()}>{label}{required&&<span>Required</span>}<Tag type={multiline?undefined:type} step={step} required={required} maxLength={maxLength} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder}/></label>;
}

export default function PlanningWorkspace({mode,reportProfile,userRole,userId,allowedPages=[],navigate,initialProjectId="",onProjectChange}) {
  const confirm = useConfirmation();
  const [projects,setProjects]=useState([]);
  const [teamProfiles,setTeamProfiles]=useState([]);
  const [projectId,setProjectId]=useState(()=>{
    if(initialProjectId)return String(initialProjectId);
    try{return window.localStorage.getItem(`sc-control-planning-project:${userId||"default"}:${mode}`)||"";}catch{return "";}
  });
  const [workspace,setWorkspace]=useState(null);
  const [planDraft,setPlanDraft]=useState(emptyPlan);
  const [phaseRows,setPhaseRows]=useState([]);
  const [draggingTaskKey,setDraggingTaskKey]=useState(null);
  const [dragOverTaskKey,setDragOverTaskKey]=useState(null);
  const [sections,setSections]=useState([]);
  const [timelineStart,setTimelineStart]=useState(localTodayDateInput);
  const [timelinePreview,setTimelinePreview]=useState(null);
  const sheetMode="onsiteSheet";

  const [documentType,setDocumentType]=useState(documentSets[mode]?.[0]||"proposal");
  const [aiConsent,setAiConsent]=useState(false);
  const [loadingProjects,setLoadingProjects]=useState(true);
  const [loadingWorkspace,setLoadingWorkspace]=useState(false);
  const [saving,setSaving]=useState(false);
  const [trackingSaved,setTrackingSaved]=useState(false);
  const [suggestingTeamMembers,setSuggestingTeamMembers]=useState(false);
  const [teamSuggestionFeedback,setTeamSuggestionFeedback]=useState(null);
  const [reopeningManload,setReopeningManload]=useState(false);
  const [generating,setGenerating]=useState(false);
  const [templateExporting,setTemplateExporting]=useState(false);
  const [templateFile,setTemplateFile]=useState(null);
  useEffect(()=>()=>{if(templateFile)URL.revokeObjectURL(templateFile.url);},[templateFile]);
  useEffect(()=>{setTemplateFile(null);},[projectId]);
  const [proposalSavingId,setProposalSavingId]=useState(null);
  const [dirtyProposalIds,setDirtyProposalIds]=useState([]);
  const [selectedProposalId,setSelectedProposalId]=useState(null);
  const [proposalFeedback,setProposalFeedback]=useState(null);
  const proposalDraftHeading=useRef(null);
  const [generatedProposalId,setGeneratedProposalId]=useState(null);
  useEffect(()=>{
    if(!generatedProposalId||!proposalDraftHeading.current)return;
    proposalDraftHeading.current.focus();
    setGeneratedProposalId(null);
  },[generatedProposalId]);
  const [manloadDownloadConfirmOpen,setManloadDownloadConfirmOpen]=useState(false);
  const [manloadImportFile,setManloadImportFile]=useState(null);
  const [manloadImportPreview,setManloadImportPreview]=useState(null);
  const [manloadImporting,setManloadImporting]=useState(false);
  const [clearDaysScope,setClearDaysScope]=useState(null);
  const [clearingDays,setClearingDays]=useState(false);
  const [clearDaysError,setClearDaysError]=useState("");
  const [clearHeaderOpen,setClearHeaderOpen]=useState(false);
  const [clearingHeader,setClearingHeader]=useState(false);
  const [clearHeaderError,setClearHeaderError]=useState("");
  const [manloadTeamDrafts,setManloadTeamDrafts]=useState([]);
  const [activeAllocationCell,setActiveAllocationCell]=useState(null);
  const [activePhaseDurationId,setActivePhaseDurationId]=useState(null);
  useEffect(()=>{fetch("/api/team-profiles").then(r=>r.ok?r.json():{profiles:[]}).then(data=>setTeamProfiles(data.profiles||[])).catch(()=>setTeamProfiles([]));},[]);
  const activeTeamProfiles=useMemo(()=>teamProfiles.filter(profile=>profile.active&&String(profile.level||"").trim()),[teamProfiles]);
  const teamProfileRoles=useMemo(()=>[...new Set(activeTeamProfiles.map(profile=>formatProfessionalRole(profile.title,profile.level)).filter(Boolean))].sort((a,b)=>a.localeCompare(b)),[activeTeamProfiles]);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const canReview=["admin","manager","reviewer"].includes(userRole);
  const manloadTeam=useMemo(()=>orderManloadTeam(workspace?.team||[]),[workspace?.team]);
  const selectedTeamProfiles=(workspace?.team||[]).filter(member=>String(member.display_name||"").trim());
  const manloadTeamDirty=manloadTeamDrafts.length!==manloadTeam.length||manloadTeamDrafts.some((draft,slot)=>draft.memberId!==(manloadTeam[slot]?.id||null)||draft.displayName!==String(manloadTeam[slot]?.display_name||"")||draft.roleTitle!==String(manloadTeam[slot]?.role_title||""));
  const teamHeaderSlots=useMemo(()=>Array.from({length:Math.max(minimumManloadTeamSlots,manloadTeamDrafts.length)},(_,slot)=>manloadTeamDrafts[slot]),[manloadTeamDrafts]);
  const phaseColumns=useMemo(()=>[
    {key:"phaseCode",label:"Code",type:"text"},{key:"phaseName",label:"Description",type:"text"},{key:"paymentTerms",label:"Payment terms",type:"text"},
    {key:"durationDays",label:"Duration",title:"Phase duration (days)",type:"number",step:1,summary:true,readOnly:true},{key:"mandays",label:"Man-days",type:"number",readOnly:true,summary:true},
    ...teamHeaderSlots.flatMap((draft,slot)=>{
      const allocationId=draft?.memberId??draft?.draftKey??null;
      const title=draft?`${draft.displayName||"Unassigned"} · ${draft.roleTitle||"New team member"}`:"No team member assigned";
      return [
        {key:allocationId?`allocation-${allocationId}-offsite`:`allocation-empty-${slot}-offsite`,label:"Offsite",title,type:"number",step:0.5,allocationMemberId:allocationId,allocationMode:"offsiteDays",summary:true,slot},
        {key:allocationId?`allocation-${allocationId}-onsite`:`allocation-empty-${slot}-onsite`,label:"Onsite",title,type:"number",step:0.5,allocationMemberId:allocationId,allocationMode:"onsiteDays",summary:true,slot}
      ];
    })
  ],[teamHeaderSlots]);
  useEffect(()=>{setManloadTeamDrafts(manloadTeam.map(member=>({memberId:member.id,displayName:member.display_name||"",roleTitle:member.role_title||""})));},[manloadTeam]);
  const documentTypes=documentSets[mode]||documentSets.proposal;
  const title=mode==="setup"?"Manload Plan & Tracking":mode==="kickoff"?"Kick-off":mode==="team_profile"?"Team Profile":"Proposal";

  useEffect(()=>{
    let alive=true;
    fetch("/api/planning/projects").then(readResponse).then(data=>{
      if(!alive)return;
      const rows=Array.isArray(data.projects)?data.projects:[];
      setProjects(rows);
      if(rows.length){
        let savedProjectId="";
        try{savedProjectId=window.localStorage.getItem(`sc-control-planning-project:${userId||"default"}:${mode}`)||"";}catch{}
        const requested=initialProjectId?rows.find(project=>String(project.id)===String(initialProjectId)):null;
        const remembered=savedProjectId?rows.find(project=>String(project.id)===String(savedProjectId)):null;
        const initial=requested||remembered||(mode==="setup"?rows.find(project=>Number(project.manload_locked)!==1)||rows[0]:rows[0]);
        setProjectId(initial.id);
      }
    }).catch(e=>{if(alive)setError(e.message);}).finally(()=>{if(alive)setLoadingProjects(false);});
    return()=>{alive=false;};
  },[]);

  const workspaceRequest = useRef(0);
  const savedHeaderRef = useRef(null);
  const loadWorkspace=async(id,{preserveView=false}={})=>{
    const request = ++workspaceRequest.current;
    if(!id){setWorkspace(null);return;}
    setTemplateFile(null);
    setTeamSuggestionFeedback(null);
    setTrackingSaved(false);
    setManloadImportFile(null);setManloadImportPreview(null);
    if(!preserveView)setLoadingWorkspace(true);setError("");setNotice("");setAiConsent(false);
    try{
      const data=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(id)}`));
      if(request!==workspaceRequest.current)return;
      setWorkspace(data);setDirtyProposalIds([]);setSelectedProposalId(null);setProposalFeedback(null);
      const firstDate=(data.phases||[]).map(p=>p.start_date).filter(Boolean).sort()[0];
      setTimelineStart(firstDate||localTodayDateInput());setTimelinePreview(null);
      setSections((data.sections||[]).map(section=>({...section,clientKey:`section-${section.id}`,dirty:false})));
      setPhaseRows((data.phases||[]).map(p=>({id:p.id,sectionId:p.section_id,clientKey:`phase-${p.id}`,phaseCode:p.phase_code,phaseName:p.phase_name,paymentTerms:p.payment_terms||"",startDate:p.start_date||"",endDate:p.end_date||"",durationDays:String(p.duration_days??0),mandays:String(p.mandays??0),onsiteDays:String(p.onsite_days??0),offsiteDays:String(p.offsite_days??0),memberAllocations:readAllocations(p.member_allocations),responsibleMembers:p.responsible_members||"",dirty:false})));
      const plan=data.plan;
      const loadedHeader=plan?{
        serviceSummary:plan.service_summary||"",plannedDurationDays:plan.planned_duration_days??"",inScopeHeadcount:plan.in_scope_headcount??"",deliveryMode:plan.delivery_mode||"Hybrid",
        communicationsLanguage:plan.communications_language||"",documentLanguage:plan.document_language||"",inScopeDepartments:plan.in_scope_departments||"",primaryStorage:plan.primary_storage||"",
        thirdParties:plan.third_parties||"",paymentTerms:plan.payment_terms||"",assumptions:plan.assumptions||"",sourceReference:plan.source_reference||"",
        consultantProfile:plan.consultant_profile||"",proposalContactName:plan.proposal_contact_name||"",proposalContactRole:plan.proposal_contact_role||"",
        proposalContactPhone:plan.proposal_contact_phone||"",proposalContactEmail:plan.proposal_contact_email||"",deliverables:plan.deliverables||"",
        proposalRevision:plan.proposal_revision??"",preparedBy:plan.prepared_by||"",manloadDate:plan.manload_date||"",manloadCustomerName:plan.manload_customer_name||data.project?.client||"",manloadProjectCode:plan.manload_project_code||data.project?.project_code||data.project?.id||"",manloadProjectName:plan.manload_project_name||data.project?.name||"",manloadServiceName:plan.manload_service_name||data.project?.service_name||"",onsiteManloadDate:plan.onsite_manload_date||plan.offsite_manload_date||"",offsiteManloadDate:plan.onsite_manload_date||plan.offsite_manload_date||"",onsiteScope:plan.onsite_scope||plan.offsite_scope||"",offsiteScope:plan.onsite_scope||plan.offsite_scope||"",securityConsultant:plan.security_consultant||"",teamGroupLabel:plan.team_group_label||"Quality and Other Standard Planned MD"
      }:{...emptyPlan,manloadCustomerName:data.project?.client||"",manloadProjectCode:data.project?.project_code||data.project?.id||"",manloadProjectName:data.project?.name||"",manloadServiceName:data.project?.service_name||""};
      savedHeaderRef.current=JSON.stringify(loadedHeader);setPlanDraft(loadedHeader);
    }catch(e){if(request===workspaceRequest.current){setError(e.message);setWorkspace(null);}}finally{if(request===workspaceRequest.current)setLoadingWorkspace(false);}
  };
  useEffect(()=>{loadWorkspace(projectId);return()=>{workspaceRequest.current++;};},[projectId]);
  useEffect(()=>{if(!projectId)return;try{window.localStorage.setItem(`sc-control-planning-project:${userId||"default"}:${mode}`,String(projectId));}catch{}},[projectId,userId,mode]);
  const hasUnsavedWork=()=>(mode==="setup"&&savedHeaderRef.current!==null&&JSON.stringify(planDraft)!==savedHeaderRef.current)||sections.some(s=>s.dirty)||phaseRows.some(r=>r.dirty)||manloadTeamDirty||dirtyProposalIds.length>0;
  const confirmDiscard=async()=>!hasUnsavedWork()||await confirm({
    title:"Discard unsaved changes?",description:"Changes to this workspace since your last save will be lost.",
    confirmLabel:"Discard changes",intent:"danger"
  });
  const refresh=async()=>{if(await confirmDiscard())loadWorkspace(projectId);};
  const briefApproved=workspace?.brief?.is_approved===1;
  const manloadReadOnly=mode==="setup"&&Number(workspace?.project?.manload_locked)===1;
  const projectTeamReadOnly=mode==="team_profile"&&Number(workspace?.project?.manload_locked)===1;
  const totalManDays=useMemo(()=>phaseRows.reduce((n,p)=>n+allocationTotals(p,sheetMode).mandays,0),[phaseRows,sheetMode]);
  const totalDuration=useMemo(()=>sections.reduce((n,s)=>n+Number(s.duration_days||0),0),[sections]);

  const previewManloadImport=async()=>{
    if(!manloadImportFile||manloadImporting)return;
    setManloadImporting(true);setError("");setNotice("");setManloadImportPreview(null);
    try{
      const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||"").split(",")[1]||"");reader.onerror=()=>reject(new Error("Could not read the selected workbook."));reader.readAsDataURL(manloadImportFile);});
      const preview=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/import-preview`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({base64})}));
      setManloadImportPreview(preview);
    }catch(e){setError(e.message);}finally{setManloadImporting(false);}
  };
  const applyManloadImport=async()=>{
    if(!manloadImportPreview?.canImport||manloadImporting)return;
    setManloadImporting(true);setError("");setNotice("");
    try{
      await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/import-apply`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:manloadImportPreview.token})}));
      setManloadImportPreview(null);setManloadImportFile(null);const picker=window.document.getElementById("manload-workbook-file");if(picker)picker.value="";
      await loadWorkspace(projectId);setNotice("Manload data imported from the workbook. Review it and save any further edits before downloading.");
    }catch(e){setError(e.message);}finally{setManloadImporting(false);}
  };
  const requestClearDays=scope=>{setClearDaysError("");setClearDaysScope(scope);};
  const confirmClearDays=async()=>{
    if(saving||clearingDays||!clearDaysScope)return;
    const sheetName="Manload Plan & Tracking";
    const pendingHeader=planDraft,pendingSections=sections.filter(section=>section.dirty);
    setClearingDays(true);setError("");setNotice("");setClearDaysError("");
    try{
      await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/clear-days`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sheetKey:clearDaysScope})}));
      setClearDaysScope(null);await loadWorkspace(projectId);setPlanDraft(pendingHeader);if(pendingSections.length)setSections(current=>current.map(section=>{const pending=pendingSections.find(item=>item.id===section.id);return pending?{...section,section_name:pending.section_name,duration_days:pending.duration_days,dirty:true}:section;}));setNotice(`${sheetName} day allocations and Manload team names cleared.`);
    }catch(e){setClearDaysError(e.message);}finally{setClearingDays(false);}
  };
  const confirmClearHeader=async()=>{
    if(saving||clearingHeader)return;
    const clearedDraft={...planDraft,manloadDate:"",manloadCustomerName:"",manloadProjectCode:"",manloadProjectName:"",manloadServiceName:"",onsiteManloadDate:"",offsiteManloadDate:"",onsiteScope:"",offsiteScope:"",securityConsultant:"",proposalRevision:"",preparedBy:""};
    setClearingHeader(true);setError("");setNotice("");setClearHeaderError("");
    try{
      await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/plan`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(clearedDraft)}));
      setClearHeaderOpen(false);setPlanDraft(clearedDraft);await loadWorkspace(projectId);setNotice("Manload header fields cleared.");
    }catch(e){setClearHeaderError(e.message);}finally{setClearingHeader(false);}
  };

  const finishTaskDrag=()=>{setDraggingTaskKey(null);setDragOverTaskKey(null);};
  const dropTask=(targetKey)=>{
    if(!draggingTaskKey||draggingTaskKey===targetKey){finishTaskDrag();return;}
    setPhaseRows(rows=>{
      const from=rows.findIndex(row=>row.clientKey===draggingTaskKey),to=rows.findIndex(row=>row.clientKey===targetKey);
      if(from<0||to<0||rows[from].sectionId!==rows[to].sectionId)return rows;
      const sectionId=rows[from].sectionId;
      const siblingIndexes=rows.map((row,index)=>row.sectionId===sectionId?index:-1).filter(index=>index>=0);
      const siblings=siblingIndexes.map(index=>rows[index]);
      const fromSibling=siblings.findIndex(row=>row.clientKey===draggingTaskKey),toSibling=siblings.findIndex(row=>row.clientKey===targetKey);
      const [moved]=siblings.splice(fromSibling,1);siblings.splice(toSibling,0,moved);
      const next=[...rows];siblingIndexes.forEach((index,siblingIndex)=>{next[index]=siblings[siblingIndex];});
      return next.map((row,index)=>({...row,position:index+1,dirty:true}));
    });
    finishTaskDrag();
  };
  const updatePhaseCell=(rowIndex,column,value)=>setPhaseRows(rows=>rows.map((row,index)=>{
    if(index!==rowIndex)return row;
    if(column.allocationMemberId){
      const memberId=String(column.allocationMemberId),current=readAllocations(row.memberAllocations),sheet={...(current[sheetMode]||{})};
      const nextAllocations={...current,[sheetMode]:{...sheet,[memberId]:{onsiteDays:sheet[memberId]?.onsiteDays??"",offsiteDays:sheet[memberId]?.offsiteDays??"",[column.allocationMode]:value}}};
      const next={...row,memberAllocations:nextAllocations,dirty:true};return {...next,...allocationTotals(next,sheetMode)};
    }
    return {...row,[column.key]:value,dirty:true};
  }));
  const pastePhaseCells=(event,rowIndex,key)=>{
    const text=event.clipboardData?.getData("text/plain")||"";
    if(!/[\t\r\n]/.test(text))return;
    event.preventDefault();
    const startColumn=Math.max(0,phaseColumns.findIndex(column=>column.key===key));
    const matrix=text.replace(/\r/g,"").trimEnd().split("\n").map(line=>line.split("\t"));
    if(matrix.length&&/^(code|phase code)$/i.test(matrix[0][0]?.trim()||""))matrix.shift();
    setPhaseRows(rows=>{
      const next=rows.map(row=>({...row}));
      matrix.forEach((cells,r)=>cells.forEach((value,c)=>{
        const targetColumn=phaseColumns[startColumn+c];if(!targetColumn||targetColumn.readOnly)return;
        const targetIndex=rowIndex+r;
        while(next.length<=targetIndex)next.push(emptyPhase());
        const targetRow=next[targetIndex];
        if(targetColumn.allocationMemberId){
          const memberId=String(targetColumn.allocationMemberId),current=readAllocations(targetRow.memberAllocations),sheet={...(current[sheetMode]||{})};
          const updated={...targetRow,memberAllocations:{...current,[sheetMode]:{...sheet,[memberId]:{onsiteDays:sheet[memberId]?.onsiteDays??"",offsiteDays:sheet[memberId]?.offsiteDays??"",[targetColumn.allocationMode]:value.trim()}}},dirty:true};
          next[targetIndex]={...updated,...allocationTotals(updated,sheetMode)};
        }else next[targetIndex]={...targetRow,[targetColumn.key]:value.trim(),dirty:true};
      }));
      return next.map((row,index)=>({...row,position:index+1,dirty:true}));
    });
  };
  const saveManloadHeader=async()=>{
    if(saving)return;
    setSaving(true);setError("");setNotice("");
    try{
      const data=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/plan`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(planDraft)}));
      if(data.planning?.plan)setWorkspace(current=>current?{...current,plan:data.planning.plan}:current);
      savedHeaderRef.current=JSON.stringify(planDraft);
      setNotice("Project planning details saved.");
    }catch(e){setError(e.message);}finally{setSaving(false);}
  };
  const saveProjectTeam=async()=>{
    if(saving||!projectId)return false;
    const slots=manloadTeamDrafts.map(slot=>({memberId:slot.memberId,displayName:slot.displayName.trim(),roleTitle:slot.roleTitle.trim()}));
    if(!slots.length||slots.some(slot=>!slot.displayName||!slot.roleTitle)){setError("Choose a role and team member for every project team slot before saving.");return false;}
    const names=slots.map(slot=>slot.displayName.toLocaleLowerCase());
    if(new Set(names).size!==names.length){setError("Each project team member must be unique. Remove any duplicate names before saving.");return false;}
    setSaving(true);setError("");setNotice("");setTeamSuggestionFeedback(null);
    try{
      const result=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/team-slots`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots})}));
      const savedTeam=orderManloadTeam(result.planning?.team||[]);
      setWorkspace(current=>current?{...current,...result.planning}:current);
      if (mode === "team_profile") {
        setPhaseRows(rows => rows.map(row => {
          const saved = result.planning.phases.find(phase => phase.id === row.id);
          return saved ? {...row,memberAllocations:readAllocations(saved.member_allocations),dirty:false} : row;
        }));
      }
      setManloadTeamDrafts(savedTeam.map(member=>({memberId:member.id,displayName:member.display_name||"",roleTitle:member.role_title||""})));
      setNotice("Project team saved. The updated members are now included in this project’s Manload team.");
      return true;
    }catch(e){setError(e.message||"Could not save the project team.");return false;}finally{setSaving(false);}
  };
  const saveManloadWorksheet=async({includeHeader=false,continueToProposal=false}={})=>{
    if(saving)return false;
    setTrackingSaved(false);
    setTeamSuggestionFeedback(null);
    // Save only rows the user actually changed (plus newly added rows).
    // Legacy/untouched rows may contain incomplete fields and must not block
    // unrelated edits from being saved.
    const changedSections=sections.filter(section=>section.dirty),changedRows=phaseRows.filter(row=>!row.id||row.dirty);
    if(changedRows.some(row=>!String(row.phaseCode||"").trim()||!String(row.phaseName||"").trim())){setError("Every edited or new task row needs both a code and description.");return false;}
    const slots=manloadTeamDrafts.map(slot=>({memberId:slot.memberId,displayName:slot.displayName.trim(),roleTitle:slot.roleTitle.trim()}));
    if(manloadTeamDirty&&(!slots.length||slots.length>50)){setError("A Manload must contain between 1 and 50 team member slots.");return false;}
    if(continueToProposal&&slots.some(slot=>!slot.roleTitle||!slot.displayName)){setError("Choose a Position / Role and a Team Member for every Manload slot before finalizing.");return false;}
    const names=slots.map(slot=>slot.displayName.toLocaleLowerCase()).filter(Boolean);
    if((manloadTeamDirty||continueToProposal)&&new Set(names).size!==names.length){setError("Each Manload team member must have a unique name.");return false;}
    setSaving(true);setError("");setNotice("");
    try{
      if(includeHeader){await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/plan`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(planDraft)}));savedHeaderRef.current=JSON.stringify(planDraft);}
      let teamForSaving=workspace?.team||[];
      const savedDraftMembers=new Map();
      if(manloadTeamDirty){
        const response=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/team-slots`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots})}));
        teamForSaving=orderManloadTeam(response.planning.team);
        manloadTeamDrafts.forEach((draft,index)=>{
          if(draft.draftKey)savedDraftMembers.set(draft.draftKey,teamForSaving[index].id);
        });
        // Keep the assigned IDs locally if a later task save fails and is retried.
        setWorkspace(current=>current?{...current,team:response.planning.team}:current);
        if(savedDraftMembers.size)setPhaseRows(current=>current.map(row=>({
          ...row,memberAllocations:remapManloadDraftAllocations(readAllocations(row.memberAllocations),savedDraftMembers)
        })));
      }
      for(const section of changedSections){
        if(!section.id)continue;
        await readResponse(await fetch(`/api/planning/sections/${section.id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({sectionName:section.section_name,durationDays:section.duration_days})}));
      }
      for(const row of changedRows){
        const memberAllocations=remapManloadDraftAllocations(readAllocations(row.memberAllocations),savedDraftMembers),sheetAllocations=memberAllocations[sheetMode]||{};
        const hasWorksheetAllocations=Object.keys(memberAllocations.onsiteSheet||{}).length>0||Object.keys(memberAllocations.offsiteSheet||{}).length>0;
        const assignedMembers=teamForSaving.filter(member=>{const allocation=sheetAllocations[String(member.id)];return Number(allocation?.offsiteDays||0)>0||Number(allocation?.onsiteDays||0)>0;}).map(member=>member.display_name).filter(Boolean);
        const hasAllocationEntries=Object.keys(memberAllocations).length>0;
        const allSheetTotals=["onsiteSheet","offsiteSheet"].reduce((total,key)=>{const value=allocationTotals(row,key);return {onsiteDays:total.onsiteDays+value.onsiteDays,offsiteDays:total.offsiteDays+value.offsiteDays,mandays:total.mandays+value.mandays};},{onsiteDays:0,offsiteDays:0,mandays:0});
        const rowPosition=phaseRows.findIndex(item=>item.clientKey===row.clientKey)+1;
        const payload={sectionId:row.sectionId,phaseCode:row.phaseCode,phaseName:row.phaseName,paymentTerms:row.paymentTerms,memberAllocations,startDate:row.startDate,endDate:row.endDate,durationDays:row.durationDays,mandays:hasWorksheetAllocations?allSheetTotals.mandays:Number(row.mandays||0),onsiteDays:hasWorksheetAllocations?allSheetTotals.onsiteDays:row.onsiteDays,offsiteDays:hasWorksheetAllocations?allSheetTotals.offsiteDays:row.offsiteDays,responsibleMembers:assignedMembers.join(", ")||(hasAllocationEntries?"":row.responsibleMembers),position:rowPosition};
        const url=row.id?`/api/planning/phases/${row.id}`:`/api/planning/projects/${encodeURIComponent(projectId)}/phases`;
        try{
          const result=await readResponse(await fetch(url,{method:row.id?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}));
          const persisted=result.planning?.phases?.find(p=>row.id?p.id===row.id:p.phase_code===payload.phaseCode);
          if(persisted)setPhaseRows(current=>current.map(r=>r.clientKey===row.clientKey?{...r,id:persisted.id,memberAllocations,dirty:false}:r));
        }catch(error){throw new Error(`Could not save task ${row.phaseCode||"(new task)"}: ${error.message}`);}
      }
      const pendingHeader=planDraft;
      if(continueToProposal){
        const next=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/complete`,{method:"POST"}));
        if(next.project)setProjects(current=>current.map(project=>project.id===next.project.id?{...project,...next.project}:project));
      }
      await loadWorkspace(projectId,{preserveView:true});
      if(!includeHeader)setPlanDraft(pendingHeader);
      if(continueToProposal)navigate(canOpenTeamProfile?"Team Profile":"Proposal",projectId);
      else setTrackingSaved(true);
      return true;
    }catch(e){setError(e.message);return false;}finally{setSaving(false);}
  };
  const reopenManload=async()=>{
    if(reopeningManload)return;
    setReopeningManload(true);setError("");setNotice("");
    try{
      const data=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/reopen`,{method:"POST"}));
      if(data.project)setProjects(current=>current.map(project=>project.id===data.project.id?{...project,...data.project}:project));
      await loadWorkspace(projectId);
      setNotice(mode==="team_profile"?"Manload is editable again. You can now update the project team.":"Manload is editable again. Finalize & Continue when your changes are ready.");
    }catch(e){setError(e.message);}finally{setReopeningManload(false);}
  };
  const deletePhase=async p=>{
    const row=phaseRows.find(item=>item.clientKey===p.clientKey);
    if(!row?.id){setPhaseRows(rows=>rows.filter(item=>item.clientKey!==p.clientKey));return;}
    if(!await confirm({title:"Delete task?",description:`This removes ${p.phaseCode} — ${p.phaseName} and its allocations from the worksheet.`,confirmLabel:"Delete task",intent:"danger"}))return;
    setError("");setNotice("");try{await readResponse(await fetch(`/api/planning/phases/${row.id}`,{method:"DELETE"}));setPhaseRows(rows=>rows.filter(item=>item.id!==row.id));setNotice("Task deleted. Other edits are preserved.");}catch(e){setError(e.message);}
  };
  const updateManloadTeamStructure=async(nextDrafts)=>{
    if(saving)return;
    if(!nextDrafts.length||nextDrafts.length>50){setError("A Manload must contain between 1 and 50 team members.");return;}
    const names=nextDrafts.map(member=>member.displayName.trim().toLocaleLowerCase()).filter(Boolean);
    if(new Set(names).size!==names.length){setError("Each Manload team member must have a unique name.");return;}
    setSaving(true);setError("");setNotice("");
    try{
      await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/team-slots`,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots:nextDrafts.map(member=>({memberId:member.memberId,displayName:member.displayName.trim(),roleTitle:member.roleTitle.trim()}))})}));
      await loadWorkspace(projectId,{preserveView:true});setNotice("Manload team members updated.");
    }catch(e){setError(e.message);}finally{setSaving(false);}
  };
  const suggestTeamMembers=async()=>{
    if(saving||suggestingTeamMembers||manloadReadOnly)return;
    setSuggestingTeamMembers(true);
    setTeamSuggestionFeedback(null);
    setError("");setNotice("");
    try{
      const slots=manloadTeamDrafts.map(({displayName,roleTitle})=>({displayName,roleTitle}));
      const data=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/manload/team-suggestions`,{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slots})
      }));
      const bySlot=new Map(data.suggestions.map(suggestion=>[suggestion.index,suggestion]));
      setManloadTeamDrafts(current=>current.map((member,index)=>{
        const suggestion=bySlot.get(index);
        return member.displayName.trim()||!suggestion?member:{...member,displayName:suggestion.displayName,roleTitle:suggestion.roleTitle};
      }));
      setTemplateFile(null);
      const count=data.suggestions.length;
      const remaining=data.remainingSlots? ` ${data.remainingSlots} ${data.remainingSlots===1?"slot still needs":"slots still need"} a member.`:"";
      setTeamSuggestionFeedback({message:`${count} ${count===1?"suggestion":"suggestions"} added. Review the picks and select Save Tracking.${remaining}`});
    }catch(error){
      setTeamSuggestionFeedback({message:error.message||"Could not suggest team members.",error:true});
    }finally{setSuggestingTeamMembers(false);}
  };
  const editManloadTeamSlot=(slot,changes)=>{
    setTeamSuggestionFeedback(null);
    setTemplateFile(null);
    setManloadTeamDrafts(current=>current.map((entry,index)=>index===slot?{...entry,...changes}:entry));
  };
  const addManloadTeamSlot=()=>{
    setTeamSuggestionFeedback(null);
    setTemplateFile(null);
    setError("");
    setNotice("");
    const draftKey=`draft-${globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random()}`}`;
    setManloadTeamDrafts(current=>[...current,{memberId:null,draftKey,displayName:"",roleTitle:""}]);
    requestAnimationFrame(()=>{
      const slot=manloadTeamDrafts.length+1;
      const role=window.document.querySelector(`#manload-worksheet-panel [aria-label="Role for team slot ${slot}"]`);
      if(role){
        role.focus({preventScroll:true});
        const panel=role.closest("#manload-worksheet-panel");
        panel.scrollLeft=Math.max(panel.scrollLeft,role.getBoundingClientRect().right-panel.getBoundingClientRect().right+panel.scrollLeft+16);
      }
    });
  };
  const removeManloadTeamSlot=async slot=>{
    if(saving||manloadTeamDrafts.length<=1)return;
    const member=manloadTeamDrafts[slot],id=String(member.memberId??member.draftKey);
    if(!await confirm({
      title:member.displayName.trim()?"Remove team member?":"Remove team slot?",
      description:member.displayName.trim()? `${member.displayName.trim()} and their allocations will be removed when you save tracking.` : "This slot and its allocations will be removed when you save tracking.",
      confirmLabel:member.displayName.trim()?"Remove member":"Remove slot",intent:"danger"
    }))return;
    setTemplateFile(null);
    setManloadTeamDrafts(current=>current.filter((_,index)=>index!==slot));
    setPhaseRows(current=>current.map(row=>{
      const allocations=structuredClone(readAllocations(row.memberAllocations));
      let changed=false;
      for(const sheet of ["onsiteSheet","offsiteSheet","legacyShared"])if(Object.hasOwn(allocations[sheet]||{},id)){delete allocations[sheet][id];changed=true;}
      if(!changed)return row;
      const updated={...row,memberAllocations:allocations,mandays:"0",dirty:true};
      return {...updated,...allocationTotals(updated,sheetMode)};
    }));
    setNotice("Team assignment removed from the draft. Save Manload to apply the changes.");
  };
  const addSection=async()=>{
    let n=sections.length+1;while(sections.some(s=>s.section_name==="Phase "+n))n++;const sectionName="Phase "+n;
    setSaving(true);setError("");setNotice("");
    try{const result=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/sections`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({sectionName,durationDays:0})}));setSections(current=>[...current,...result.planning.sections.filter(s=>!current.some(old=>old.id===s.id)).map(s=>({...s,clientKey:"section-"+s.id,dirty:false}))]);setNotice("Phase group added.");}
    catch(e){setError(e.message);}finally{setSaving(false);}
  };
  const updateSection=(id,key,value)=>setSections(items=>items.map(item=>item.id===id?{...item,[key]:value,dirty:true}:item));
  const deleteSection=async section=>{
    if(saving)return;
    if(phaseRows.some(row=>row.sectionId===section.id)){setError("Delete the tasks in this Phase before deleting the Phase.");return;}
    if(!await confirm({title:"Delete phase group?",description:`This removes the phase group “${section.section_name}” from Manload.`,confirmLabel:"Delete phase",intent:"danger"}))return;
    setSaving(true);setError("");setNotice("");
    try{await readResponse(await fetch(`/api/planning/sections/${section.id}`,{method:"DELETE"}));setSections(current=>current.filter(s=>s.id!==section.id));setNotice("Phase deleted.");}
    catch(e){setError(e.message);}finally{setSaving(false);}
  };
  const addTask=section=>{
    setError("");setNotice("");
    setPhaseRows(rows=>[...rows,{...emptyPhase(),sectionId:section.id}].map((row,index)=>({...row,position:index+1,dirty:true})));
  };

  const saveTimeline=async()=>{
    if(saving)return;
    const tasks=phaseRows.filter(row=>row.dirty).map(({id,startDate,endDate})=>({id,startDate,endDate}));
    if(!tasks.length)return;
    setSaving(true);setError("");setNotice("");
    try {
      const result=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/timeline`,{
        method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({tasks})
      }));
      if(result.planning?.phases)setWorkspace(current=>current?{...current,phases:result.planning.phases}:current);
      setPhaseRows(rows=>rows.map(row=>({...row,dirty:false})));
      setTimelinePreview(null);
      setNotice("Timeline saved to this project. Generate a new Proposal to include these dates.");
    } catch(error) { setError(error.message); }
    finally { setSaving(false); }
  };
  const timelineSheet=planningWorksheet(planDraft.deliveryMode);
  const timelineTasks=useMemo(()=>phaseRows.map(row=>planningTask({
    id:row.id,section_id:row.sectionId,phase_code:row.phaseCode,phase_name:row.phaseName,
    duration_days:Number(row.durationDays||0),mandays:Number(row.mandays||0),
    onsite_days:Number(row.onsiteDays||0),offsite_days:Number(row.offsiteDays||0),
    member_allocations:JSON.stringify(row.memberAllocations||{}),responsible_members:row.responsibleMembers,
    start_date:row.startDate,end_date:row.endDate
  },workspace?.team||[],timelineSheet)),[phaseRows,workspace?.team,timelineSheet]);
  const buildTimeline=async()=>{
    setError("");setNotice("");
    try {
      const preview=proposeTimeline(timelineStart,sections,timelineTasks);
      if(phaseRows.some(r=>r.startDate||r.endDate)&&!await confirm({title:"Replace draft timeline dates?",description:"The new dates will be shown in the draft. Select Save Timeline to apply them to the project.",confirmLabel:"Replace draft dates"}))return;
      const byId=new Map(preview.dates.map(d=>[d.id,d]));
      setPhaseRows(rows=>rows.map(row=>({...row,startDate:byId.get(row.id).startDate,endDate:byId.get(row.id).endDate,dirty:true})));
      setTimelinePreview(preview);setTemplateFile(null);
      setNotice("Suggested dates created from Manload. Review and save the Timeline.");
    } catch(error){setError(error.message);}
  };
  const changeTimelineDate=(id,field,value)=>{
    setPhaseRows(rows=>rows.map(row=>row.id===id?{...row,[field]:value,dirty:true}:row));
    setTimelinePreview(null);setTemplateFile(null);
  };

  const generateDocument=async()=>{
    if((mode!=="proposal"&&!aiConsent)||generating)return;
    if(mode==="proposal"&&phaseRows.some(row=>row.dirty)){setError("Save Timeline changes before generating the Proposal.");return;}
    setGenerating(true);setError("");setNotice("");
    try{
      const data=await readResponse(await fetch(`/api/planning/projects/${encodeURIComponent(projectId)}/documents`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({documentType:mode==="proposal"?"proposal":documentType,confirmAiProcessing:aiConsent})}));
      setWorkspace(current=>current?{...current,documents:[data.document,...(current.documents||[])]}:current);setAiConsent(false);
      if(data.document.document_type==="proposal"){
        setSelectedProposalId(data.document.id);
        setProposalFeedback(null);
        setGeneratedProposalId(data.document.id);
      }
      setNotice(`${documentLabels[data.document.document_type]} draft generated and saved to this project.`);
    }catch(e){setError(e.message);}finally{setGenerating(false);}
  };
  const updateProposalField=(documentId,fieldId,value)=>{
    setWorkspace(current=>current?{...current,documents:(current.documents||[]).map(doc=>{
      if(doc.id!==documentId)return doc;
      const draft=readProposalDraft(doc.content_markdown);if(!draft)return doc;
      return {...doc,content_markdown:JSON.stringify({...draft,fields:draft.fields.map(field=>field.id===fieldId?{...field,value,updated:value!==field.originalValue}:field)})};
    })}:current);
  };
  const saveProposalDocument=async(documentId,{download=false,save=true}={})=>{
    const doc=workspace?.documents?.find(item=>item.id===documentId);const draft=readProposalDraft(doc?.content_markdown);
    if(!draft||proposalSavingId!==null)return false;
    const format=download?"docx":"";
    setProposalSavingId(documentId);setProposalFeedback(null);setError("");setNotice("");
    try{
      if(save){
        const data=await readResponse(await fetch("/api/planning/documents/"+documentId+"/content",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({contentMarkdown:JSON.stringify(draft)})}));
        setWorkspace(current=>current?{...current,documents:(current.documents||[]).map(item=>item.id===documentId?data.document:item)}:current);
        setDirtyProposalIds(ids=>ids.filter(id=>id!==documentId));
      }
      if(download){
        const response=await fetch("/api/planning/documents/"+documentId+"/export/"+format,{credentials:"same-origin"});
        if(!response.ok){const result=await response.json().catch(()=>({}));throw new Error(result.error||"Could not download the selected Proposal export.");}
        const blob=await response.blob(),url=URL.createObjectURL(blob);
        const filename=responseFilename(response)||projectDownloadFilename(workspace?.project||{id:projectId},"proposal","docx",workspace?.plan);
        const a=window.document.createElement("a");a.href=url;a.download=filename;a.click();
        window.setTimeout(()=>URL.revokeObjectURL(url),60000);
        setProposalFeedback({message:"Word document downloaded."});
      }else setProposalFeedback({message:"Draft saved."});
      return true;
    }catch(e){setProposalFeedback({message:e.message,error:true});return false;}
    finally{setProposalSavingId(null);}
  };
  const downloadTemplate=async(type=documentType)=>{
    if(templateExporting||!projectId)return;
    if(saving)return;
    setTemplateFile(null);setTemplateExporting(true);setError("");setNotice("");
    try{
      if(type==="manload"&&!manloadReadOnly){
        const saved=await saveManloadWorksheet({includeHeader:true});
        if(!saved)return;
      }
      const endpoint=`/api/planning/projects/${encodeURIComponent(projectId)}/template-export/${encodeURIComponent(type)}`;
      const headers=type==="kickoff"?{"X-SC-Draft-With-Local-AI":"1"}:undefined;
      const response=await fetch(endpoint,{credentials:"same-origin",cache:"no-store",headers});
      if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||"Document generation failed (HTTP "+response.status+").");}
      if(type==="manload"&&response.headers.get("X-SC-Manload-Layout")!==manloadWorkbookLayout){
        throw new Error("Manload export is running an older server version. Restart SC Control Center, then download the workbook again.");
      }
      if(!response.headers.get("Content-Disposition")?.startsWith("attachment")){
        throw new Error("The server did not return a downloadable file. Refresh the workspace and try again.");
      }
      const blob=await response.blob(),url=URL.createObjectURL(blob);
      const filename=responseFilename(response)||projectId+"-"+type+"-template."+(documentExportFormats[type]||"xlsx");
      if(type==="team_profile")await loadWorkspace(projectId,{preserveView:true});
      setTemplateFile({url,filename});
      const anchor=window.document.createElement("a");
      anchor.href=url;
      anchor.download=filename;
      anchor.hidden=true;
      window.document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setManloadDownloadConfirmOpen(false);
      const deliverySource=response.headers.get("X-SC-Kickoff-Delivery");
      const sourceNote=type==="kickoff"?(["colab","local-ai"].includes(deliverySource)?" Colab AI suggested delivery milestones.":" Delivery conditions follow the saved Timeline."):"";
      setNotice(documentLabels[type]+" file is ready."+sourceNote);
    }catch(error){setError(error.message||"The document could not be downloaded.");}
    finally{setTemplateExporting(false);}
  };
  const confirmManloadDownload=()=>{setManloadDownloadConfirmOpen(false);downloadTemplate();};
  const updateDocumentStatus=async(doc,reviewStatus)=>{
    if(reviewStatus==="Issued"){
      const draft=readProposalDraft(doc.content_markdown);
      const missing=missingProposalFields(draft);
      if(!draft||missing.length||isStaleProposal(draft)||timelineDirty||timelineIncomplete){
        setError(missing.length?"Complete these fields before issuing: "+missing.map(f=>f.label).join(", "):"Save the Timeline and regenerate the Proposal before issuing.");
        return;
      }
      if(!await confirm({title:"Issue this Proposal?",description:"This revision will become read-only. Create a new draft to make later changes.",confirmLabel:"Issue Proposal"}))return;
    }
    setError("");setNotice("");try{
      const data=await readResponse(await fetch(`/api/planning/documents/${doc.id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({reviewStatus})}));
      setWorkspace(current=>current?{...current,documents:current.documents.map(d=>d.id===doc.id?data.document:d)}:current);setNotice(`Document marked ${reviewStatus.toLowerCase()}.`);
    }catch(e){setError(e.message);}
  };
  const downloadDocument=doc=>{
    const blob=new Blob([doc.content_markdown],{type:"text/markdown;charset=utf-8"});const url=URL.createObjectURL(blob);const anchor=window.document.createElement("a");
    anchor.href=url;anchor.download=projectDownloadFilename(workspace?.project||{id:projectId},doc.document_type,"md",workspace?.plan);anchor.click();URL.revokeObjectURL(url);
  };
  const isStaleProposal=proposal=>{
    if(proposal?.snapshotVersion!==1||!allowedPages.includes("Manload"))return false;
    const source=new Map(proposal.fields.map(f=>[f.id,f]));
    const oldTasks=proposal.fields.filter(f=>f.id.startsWith("task-"));
    const currentTasks=sections.flatMap(g=>timelineTasks.filter(t=>t.section_id===g.id));
    const oldMembers=proposal.fields.filter(f=>f.id.startsWith("member-"));
    const oldGroups=proposal.fields.filter(f=>f.id.startsWith("phase-"));
    const value=id=>source.get(id)?.value||"";
    const scope=workspace?.plan?.onsite_scope||workspace?.plan?.offsite_scope;
    return value("worksheet")!=="Manload Plan & Tracking"||
      (Boolean(scope)&&value("scope")!==scope.trim())||
      oldGroups.length!==sections.length||oldGroups.some((f,i)=>f.label!==sections[i]?.section_name||Number(f.durationDays)!==Number(sections[i]?.duration_days))||
      oldTasks.length!==currentTasks.length||oldTasks.some((f,i)=>{const t=currentTasks[i];return !t||f.label!==t.phase_code||f.activity!==t.phase_name||Number(f.mandays)!==t.mandays||Number(f.onsiteDays)!==t.onsite_days||Number(f.offsiteDays)!==t.offsite_days||(f.startDate||"")!==(t.start_date||"")||(f.endDate||"")!==(t.end_date||"");})||
      oldMembers.length!==selectedTeamProfiles.length||oldMembers.some((f,i)=>f.value!==selectedTeamProfiles[i]?.display_name||f.label!==selectedTeamProfiles[i]?.role_title);
  };
  const visibleDocuments=workspace?.documents?.filter(d=>documentTypes.includes(d.document_type))||[];
  const selectedProposal=visibleDocuments.find(d=>d.id===selectedProposalId)||visibleDocuments.find(d=>d.document_type==="proposal")||visibleDocuments[0];
  const timelineDirty=phaseRows.some(row=>row.dirty);
  const timelineIncomplete=phaseRows.some(row=>!(workingDaysBetween(row.startDate,row.endDate)>0));
  const proposalBlocker=proposalReadinessBlocker({hasManloadAccess:allowedPages.includes("Manload"),hasPlan:Boolean(workspace?.plan),activityCount:workspace?.phases?.length||0,timelineDirty,timelineIncomplete});
  const selectedDraft=readProposalDraft(selectedProposal?.content_markdown);
  const proposalConfirmations=missingProposalFields(selectedDraft).length;
  const latestKickoffProposal=workspace?.documents?.find(document=>document.document_type==="proposal") || workspace?.kickoffProposal;
  const latestKickoffDraft=readProposalDraft(latestKickoffProposal?.content_markdown);
  const latestProposalStale=latestKickoffDraft?isStaleProposal(latestKickoffDraft):false;
  const canOpenTeamProfile=allowedPages.includes("Team Profile");
  const kickoffDatesComplete=phaseRows.length>0&&phaseRows.every(row=>workingDaysBetween(row.startDate,row.endDate)>0);
  const kickoffTeamRolesComplete=selectedTeamProfiles.length>0&&selectedTeamProfiles.every(member=>String(member.role_title||"").trim());
  const kickoffChecks=getKickoffReadiness({
    hasManloadAccess:allowedPages.includes("Manload"),
    hasPlan:Boolean(workspace?.plan),
    manloadFinalized:Number(workspace?.project?.manload_locked)===1,
    activityCount:phaseRows.length,
    phaseGroupCount:sections.length,
    teamCount:selectedTeamProfiles.length,
    teamRolesComplete:kickoffTeamRolesComplete,
    timelineComplete:kickoffDatesComplete,
    hasProposal:Boolean(latestKickoffProposal),
    proposalStale:latestProposalStale,
    teamProfileGenerated:Boolean(workspace?.teamProfileStatus?.generated),
    teamProfileCurrent:Boolean(workspace?.teamProfileStatus?.current),
    proposalStatus:latestKickoffProposal?.review_status||"Draft"
  });
  const kickoffDateRange=phaseRows.map(row=>row.startDate).filter(Boolean).sort();
  const kickoffHasScope=Boolean(kickoffScope(workspace?.brief?.is_approved===1?workspace.brief.project_scope:"",workspace?.plan?.onsite_scope,workspace?.project?.scope_of_work));
  const manloadStatus=!workspace?.plan?"Not saved":Number(workspace.project?.manload_locked)===1?"Finalized":"Saved · needs finalizing";
  const timelineStatus=timelineDirty?"Unsaved changes":!phaseRows.length?"Not available":timelineIncomplete?"Dates need review":"Ready";

  return <section className="module-page planning-workspace">
    <div className="module-heading"><span className="module-icon blue">{mode==="setup"?<ClipboardList size={24}/>:mode==="kickoff"||mode==="team_profile"?<Users size={24}/>:<FileText size={24}/>}</span><div><small>SC WORKFLOW / {mode==="setup"?"MANLOAD":mode==="kickoff"?"KICK-OFF":mode==="team_profile"?"TEAM PROFILE":"PROPOSAL"}</small><h2>{title}</h2><p>{mode==="team_profile"?"Prepare the project-specific Team Profile from assigned members and add extra project staff when needed.":""}</p></div></div>
    {error&&<div className="auth-error planning-alert"><AlertCircle size={16}/><span>{error}</span></div>}
    {notice&&<div className="planning-success"><CheckCircle2 size={16}/><span>{notice}</span>{templateFile&&mode!=="kickoff"&&<a className="secondary-button" href={templateFile.url} download={templateFile.filename}>Download file</a>}</div>}
    {loadingProjects?<div className="empty-state"><LoaderCircle className="spin" size={22}/><b>Loading accessible projects...</b></div>:projects.length===0?<div className="notice"><ShieldCheck size={18}/><div><b>No accessible projects</b><p>Create a project or ask an administrator to assign your project access first.</p></div></div>:<>
      <div className="planning-project-picker panel"><label htmlFor="planning-project">Project</label><select id="planning-project" disabled={saving||suggestingTeamMembers||templateExporting||generating||proposalSavingId!==null} value={projectId} onChange={async event=>{const next=event.currentTarget.value;if(!await confirmDiscard())return;setProjectId(next);onProjectChange?.(next);}}>{projects.map(p=><option key={p.id} value={p.id}>{p.name} · {p.client} · {p.project_code || p.id} · {p.stage} · {Number(p.manload_locked)===1?"Manload finalized":"Manload in progress"}</option>)}</select><button className="secondary-button" onClick={refresh} disabled={loadingWorkspace||saving||suggestingTeamMembers||templateExporting||generating||proposalSavingId!==null}><RefreshCw size={14}/> Refresh</button></div>
      {loadingWorkspace?<div className="empty-state"><LoaderCircle className="spin" size={22}/><b>Loading project plan...</b></div>:workspace&&<>
        {mode==="team_profile"&&<>
          <section className="panel planning-panel team-profile-project-panel">
            <div className="panel-heading"><div><h3>Project team</h3><p>Members come from this project’s Manload. Add extra staff here and they will be included in the generated document.</p></div><span className="proposal-count">{manloadTeamDrafts.filter(member=>member.displayName.trim()).length} members</span></div>
            {workspace.teamProfileStatus?.current&&<div className="planning-success team-profile-export-status"><CheckCircle2 size={15}/><span>Current Team Profile generated {workspace.teamProfileStatus.generatedAt?proposalTimestamp(workspace.teamProfileStatus.generatedAt):"for this project"}.</span></div>}
            {projectTeamReadOnly&&<div className="notice team-profile-lock-notice"><LockKeyhole size={18}/><div><b>Manload is finalized</b><p>Reopen Manload before changing project members. This keeps team assignments and Man-day allocations in sync.</p></div>{allowedPages.includes("Manload")&&<button className="secondary-button" type="button" onClick={reopenManload} disabled={reopeningManload||saving}><Pencil size={14}/>{reopeningManload?"Enabling edit...":"Edit Manload"}</button>}</div>}
            {manloadTeamDrafts.length===0?<div className="empty-state"><Users size={22}/><b>No project team members yet</b><span>Add a member to this project to prepare its Team Profile.</span></div>:<div className="team-profile-project-list">
              {manloadTeamDrafts.map((member,slot)=><article className="team-profile-project-member" key={member.memberId||member.draftKey||slot}>
                <div className="team-profile-project-number">{String(slot+1).padStart(2,"0")}</div>
                <div className="team-profile-project-fields">
                  <label className="planning-field">Position / Role<select aria-label={`Project team role ${slot+1}`} value={member.roleTitle} disabled={saving||projectTeamReadOnly} onChange={event=>editManloadTeamSlot(slot,{roleTitle:event.target.value,displayName:""})}>
                    <option value="">Select role</option>{member.roleTitle&&!teamProfileRoles.includes(member.roleTitle)&&<option value={member.roleTitle}>{member.roleTitle}</option>}{teamProfileRoles.map(role=><option key={role} value={role}>{role}</option>)}
                  </select></label>
                  <label className="planning-field">Team member<select aria-label={`Project team member ${slot+1}`} value={member.displayName} disabled={!member.roleTitle||saving||projectTeamReadOnly} onChange={event=>editManloadTeamSlot(slot,{displayName:event.target.value})}>
                    <option value="">{member.roleTitle?"Select member":"Select role first"}</option>{member.displayName&&!activeTeamProfiles.some(profile=>formatProfessionalRole(profile.title,profile.level)===member.roleTitle&&profile.display_name===member.displayName)&&<option value={member.displayName}>{member.displayName}</option>}{activeTeamProfiles.filter(profile=>formatProfessionalRole(profile.title,profile.level)===member.roleTitle).map(profile=><option key={profile.id} value={profile.display_name}>{profile.display_name}</option>)}
                  </select></label>
                </div>
                <button className="secondary-button" type="button" onClick={()=>removeManloadTeamSlot(slot)} disabled={saving||projectTeamReadOnly||manloadTeamDrafts.length<=1} aria-label={`Remove project team member ${slot+1}`}><Trash2 size={14}/>Remove</button>
              </article>)}
            </div>}
            <div className="planning-actions team-profile-project-actions"><button className="secondary-button" type="button" onClick={addManloadTeamSlot} disabled={saving||projectTeamReadOnly||manloadTeamDrafts.length>=50}><Plus size={14}/>Add project member</button><button className="secondary-button" type="button" onClick={saveProjectTeam} disabled={saving||projectTeamReadOnly||!manloadTeamDirty}><Save size={14}/>{saving?"Saving...":"Save project team"}</button><button className="primary-button" type="button" onClick={async()=>{if(manloadTeamDrafts.some(member=>!member.displayName.trim()||!member.roleTitle.trim())){setError("Choose a role and person for every project team slot before generating the Team Profile.");return;}if(manloadTeamDirty&&!await saveProjectTeam())return;await downloadTemplate("team_profile");}} disabled={saving||templateExporting||manloadTeamDrafts.length===0||manloadTeamDrafts.some(member=>!member.displayName.trim()||!member.roleTitle.trim())}><ArrowDownToLine size={14}/>{templateExporting?"Generating...":"Generate and Download Team Profile (.docx)"}</button></div>
          </section>
          {mode==="team_profile"&&allowedPages.includes("Proposal")&&<div className="planning-actions proposal-next-step"><span>{manloadTeamDirty?"Save the team first.":"Review the team before creating your Proposal."}</span><button className="primary-button" type="button" disabled={saving||manloadTeamDirty} onClick={()=>navigate("Proposal",projectId)}>Continue to Proposal</button></div>}
        </>}
        {mode==="setup"&&<>
          <section className={`manload-mode-banner ${manloadReadOnly?"is-readonly":"is-editing"}`} role="status" aria-live="polite">
            <span className="manload-mode-icon">{manloadReadOnly?<LockKeyhole size={19}/>:<Pencil size={19}/>}</span>
            <div className="manload-mode-copy"><strong>{manloadReadOnly?"Manload is finalized":"Manload is open for editing"}</strong><p>{manloadTeamDrafts.filter(member=>member.displayName?.trim()).length} assigned / {manloadTeamDrafts.length} team slots</p></div>
            {manloadReadOnly&&<button className="secondary-button manload-edit-button" type="button" onClick={reopenManload} disabled={reopeningManload}><Pencil size={15}/>{reopeningManload?"Enabling edit...":"Edit Manload"}</button>}
          </section>
          <fieldset className="manload-editable-fields" disabled={manloadReadOnly||saving||suggestingTeamMembers||templateExporting}>
          <details className="panel planning-panel planning-disclosure">
            <summary>Import Manload Workbook</summary>
            <div className="planning-form">
              <div className="manload-import-picker"><input id="manload-workbook-file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={event=>{setManloadImportFile(event.target.files?.[0]||null);setManloadImportPreview(null);setError("");}}/><button className="secondary-button" type="button" onClick={previewManloadImport} disabled={!manloadImportFile||manloadImporting}><Upload size={14}/>{manloadImporting?"Reading workbook...":"Preview Workbook"}</button></div>
              {error&&manloadImportFile&&<div role="alert" className="auth-error">{error}</div>}
              {manloadImportPreview&&<div className="manload-import-preview">
                <div className="manload-import-summary"><b>{manloadImportFile?.name||"Manload workbook"}</b><span>Customer: {manloadImportPreview.parsed.projectIdentity.customer||"—"}</span><span>Project code: {manloadImportPreview.parsed.projectIdentity.projectCode||"—"}</span><span>Project: {manloadImportPreview.parsed.projectIdentity.projectName||"—"}</span><span>Team: {manloadImportPreview.parsed.team.map(member=>`${member.name} (${member.role})`).join(", ")||"None"}</span><span>Service Name: {manloadImportPreview.parsed.header.serviceName||"—"}</span><span>Security Consultant: {manloadImportPreview.parsed.header.securityConsultant||"—"}</span><span>Revision: {manloadImportPreview.parsed.header.revision||"—"}</span><span>Prepared by: {manloadImportPreview.parsed.header.preparedBy||"—"}</span></div>
                <div className="manload-import-sheets">{[["onsite",manloadImportPreview.parsed.sheets.onsite]].map(([key,sheet])=><article key={key}><h4>Manload Plan &amp; Tracking</h4><p>Date: {sheet.date||"—"} · Scope: {sheet.scope||"—"}</p>{sheet.sections.map(section=><div className="manload-import-section" key={section.name}><b>{section.name} · {section.durationDays} days</b><ul>{section.tasks.map(task=><li key={task.code}><span>{task.code} · {task.description}</span><small>{task.paymentTerms?`Payment terms: ${task.paymentTerms} · `:""}Manday: {task.mandays??Object.values(task.allocations).reduce((sum,value)=>sum+Number(value.offsiteDays||0)+Number(value.onsiteDays||0),0)} · {Object.entries(task.allocations).map(([name,value])=>`${name}: ${value.offsiteDays===""?"blank":value.offsiteDays} offsite / ${value.onsiteDays===""?"blank":value.onsiteDays} onsite`).join("; ")||"No team days"}</small></li>)}</ul></div>)}</article>)}</div>
                {(manloadImportPreview.existingCounts.hasPlan||manloadImportPreview.existingCounts.sections||manloadImportPreview.existingCounts.phases||manloadImportPreview.existingCounts.team)&&<div className="planning-gate"><AlertCircle size={15}/><div><b>This import replaces existing Manload data</b></div></div>}
                <div className="planning-actions"><button className="primary-button" type="button" onClick={applyManloadImport} disabled={!manloadImportPreview.canImport||manloadImporting}><Upload size={14}/>{manloadImporting?"Importing...":(manloadImportPreview.existingCounts.hasPlan||manloadImportPreview.existingCounts.sections||manloadImportPreview.existingCounts.phases||manloadImportPreview.existingCounts.team)?"Replace Manload data from workbook":"Import workbook into Manload"}</button><button className="secondary-button" type="button" onClick={()=>{setManloadImportPreview(null);setManloadImportFile(null);const picker=window.document.getElementById("manload-workbook-file");if(picker)picker.value="";}}>Cancel</button></div>
              </div>}
            </div>
          </details>
          <details className="panel planning-panel planning-disclosure">
            <summary>Project Planning Details</summary>
            {workspace.plan?.manload_date&&!planDraft.onsiteManloadDate&&!planDraft.offsiteManloadDate&&<div className="planning-gate"><AlertCircle size={15}/><div><b>The saved project date will be used for Manload.</b></div></div>}
            <form className="planning-form" onSubmit={event=>{event.preventDefault();saveManloadWorksheet({includeHeader:true});}}>
              <div className="planning-grid three"><InputField label="Customer Name" value={planDraft.manloadCustomerName} onChange={v=>setPlanDraft({...planDraft,manloadCustomerName:v})}/><InputField label="Project code" value={planDraft.manloadProjectCode} onChange={v=>setPlanDraft({...planDraft,manloadProjectCode:v})}/><InputField label="Project Name" value={planDraft.manloadProjectName} onChange={v=>setPlanDraft({...planDraft,manloadProjectName:v})}/></div>
              <InputField label="Service Name" value={planDraft.manloadServiceName} onChange={v=>setPlanDraft({...planDraft,manloadServiceName:v})}/>
              <label className="planning-field">Delivery mode<select value={planDraft.deliveryMode} onChange={event=>setPlanDraft({...planDraft,deliveryMode:event.target.value})}>
                <option value="Onsite">Onsite</option><option value="Offsite">Offsite</option><option value="Hybrid">Hybrid</option>
              </select></label>
              <div className="planning-grid two"><InputField label="Manload date" type="date" value={planDraft.onsiteManloadDate||planDraft.offsiteManloadDate} onChange={v=>setPlanDraft({...planDraft,onsiteManloadDate:v,offsiteManloadDate:v})}/></div>
              <div className="planning-grid"><InputField className="manload-scope-field" label="Scope of work" multiline value={planDraft.onsiteScope||planDraft.offsiteScope} onChange={v=>setPlanDraft({...planDraft,onsiteScope:v,offsiteScope:v})}/></div>
              <div className="planning-grid three"><InputField label="Security Consultant" value={planDraft.securityConsultant} onChange={v=>setPlanDraft({...planDraft,securityConsultant:v})}/><InputField label="Revision" value={planDraft.proposalRevision} onChange={v=>setPlanDraft({...planDraft,proposalRevision:v})}/><InputField label="Prepared by" value={planDraft.preparedBy} onChange={v=>setPlanDraft({...planDraft,preparedBy:v})}/></div>
              <div className="planning-grid two">{[["proposalContactName","Proposal contact name"],["proposalContactRole","Contact role"],["proposalContactEmail","Work email"],["proposalContactPhone","Work phone"]].map(([key,label])=><InputField key={key} label={label} value={planDraft[key]} onChange={value=>setPlanDraft({...planDraft,[key]:value})}/>)}</div>
              {reportProfile?.displayName && <div className="planning-actions"><button type="button" className="secondary-button" onClick={()=>setPlanDraft({...planDraft,preparedBy:reportProfile.displayName})}>Use my name as preparer</button><button type="button" className="secondary-button" onClick={()=>setPlanDraft({...planDraft,proposalContactName:reportProfile.displayName,proposalContactRole:reportProfile.title,proposalContactEmail:reportProfile.email,proposalContactPhone:reportProfile.phone})}>Use my proposal contact details</button></div>}
              <div className="planning-actions"><button className="primary-button" type="submit" disabled={saving||clearingHeader}><Save size={14}/>{saving?"Saving...":"Save Project Planning Details"}</button><button className="secondary-button" type="button" onClick={()=>{setClearHeaderError("");setClearHeaderOpen(true);}} disabled={saving||clearingHeader}><Eraser size={14}/>Clear Project Planning Details</button></div>
            </form>
          </details>

          <section className="panel planning-panel">
            <div className="panel-heading"><div><h3>Manload Plan &amp; Tracking</h3><p>Use Suggest Team Members to fill empty slots from Team Profiles. Review and save the choices in Tracking.</p></div></div>
            {phaseRows.some(row=>{const a=readAllocations(row.memberAllocations);return Object.keys(a.legacyShared||{}).length>0||(Object.keys(a).length>0&&!a.onsiteSheet&&!a.offsiteSheet)||(!Object.keys(a).length&&Number(row.mandays||0)>0);})&&<div className="planning-gate"><AlertCircle size={15}/><div><b>Existing task totals need allocation review</b></div></div>}
            <div className="manload-toolbar">
              <button type="button" className="text-button manload-jump-to-team" onClick={()=>{
                const panel=window.document.getElementById("manload-worksheet-panel");
                const control=panel?.querySelector(".manload-team-name-input:enabled, .manload-team-role-input:enabled");
                control?.focus({preventScroll:true});
                panel?.querySelector(".manload-team-name-cell")?.scrollIntoView({block:"nearest",inline:"start"});
              }}>Go to team columns →</button>
              <div className="manload-toolbar-actions">
                {sections.some(section=>section.dirty)&&<span className="planning-help">Unsaved phase changes</span>}
                {!manloadReadOnly&&manloadTeamDrafts.some(member=>!member.displayName.trim())&&<button className="secondary-button" type="button" onClick={suggestTeamMembers} disabled={saving||suggestingTeamMembers}><Sparkles size={14}/>{suggestingTeamMembers?"Looking for matches…":"Suggest Team Members"}</button>}
                <button className="secondary-button" type="button" onClick={addManloadTeamSlot} disabled={saving||manloadTeamDrafts.length>=50}><Plus size={14}/>Add Team Member</button>
                <button className="secondary-button" type="button" onClick={addSection} disabled={saving}><Plus size={14}/>Add Phase Group</button>
                <button className="secondary-button" type="button" onClick={()=>requestClearDays(sheetMode)} disabled={saving||clearingDays||!phaseRows.length}><Eraser size={14}/>Clear Allocations &amp; Names</button>
              </div>
            </div>
            {teamSuggestionFeedback&&<div className={`manload-suggestion-feedback${teamSuggestionFeedback.error?" is-error":""}`} role={teamSuggestionFeedback.error?"alert":"status"}>
              {teamSuggestionFeedback.error?<AlertCircle size={15}/>:<CheckCircle2 size={15}/>}
              <span>{teamSuggestionFeedback.message}</span>
              {!teamSuggestionFeedback.error&&<button className="secondary-button" type="button" onClick={()=>saveManloadWorksheet({includeHeader:true})}>
                <Save size={14}/>Save Tracking
              </button>}
            </div>}
            <div className="planning-table-wrap manload-sheet-wrap" id="manload-worksheet-panel" role="region" aria-label="Manload Plan and Tracking worksheet" tabIndex={0}>
              <table className="planning-table manload-sheet" style={{"--manload-effort-columns":teamHeaderSlots.length*2}} onPaste={event=>{
                const field=event.target.closest("[data-phase-row][data-phase-field]");
                if(field)pastePhaseCells(event,Number(field.dataset.phaseRow),field.dataset.phaseField);
              }}>
                <colgroup>
                  <col className="manload-col-code"/><col/><col className="manload-col-payment"/><col className="manload-col-duration"/><col className="manload-col-total"/>
                  {teamHeaderSlots.flatMap((_,slot)=>[
                    <col key={`${slot}-offsite`} className="manload-col-effort"/>,
                    <col key={`${slot}-onsite`} className="manload-col-effort"/>
                  ])}
                </colgroup>
              <tbody className="manload-workbook-team-header">
                <tr>
                  <td colSpan={5} className="manload-team-picker-label member-picker-label">TEAM MEMBER</td>
                  {teamHeaderSlots.map((member,slot)=><td key={slot} colSpan={2} className="manload-team-name-cell">
                    {member&&<ManloadTeamSelect className="manload-team-name-input" label={`Name for team slot ${slot+1}`} value={member.displayName} placeholder={member.roleTitle?"Select member":"Select role first"} disabled={!member.roleTitle} onChange={event=>editManloadTeamSlot(slot,{displayName:event.target.value})}>
                      {member.displayName&&!activeTeamProfiles.some(profile=>formatProfessionalRole(profile.title,profile.level)===member.roleTitle&&profile.display_name===member.displayName)&&<option value={member.displayName}>{member.displayName}</option>}
                      {activeTeamProfiles.filter(profile=>formatProfessionalRole(profile.title,profile.level)===member.roleTitle).map(profile=><option key={profile.id} value={profile.display_name}>{profile.display_name}</option>)}
                    </ManloadTeamSelect>}
                  </td>)}
                </tr>
                <tr>
                  <td colSpan={5} className="manload-activity-group">Activities</td>
                  <td colSpan={teamHeaderSlots.length*2} className="manload-group-label">{planDraft.teamGroupLabel||"Quality and Other Standard Planned MD"}</td>
                </tr>
                <tr>
                  <td colSpan={5} className="manload-team-picker-label role-picker-label">POSITION / ROLE</td>
                  {teamHeaderSlots.map((member,slot)=><td key={slot} colSpan={2} className="manload-team-role-cell">
                    {member&&<div className="manload-team-role-controls">
                      <ManloadTeamSelect className="manload-team-role-input" label={`Role for team slot ${slot+1}`} value={member.roleTitle} placeholder="Select role" onChange={event=>editManloadTeamSlot(slot,{roleTitle:event.target.value,displayName:""})}>
                        {member.roleTitle&&!teamProfileRoles.includes(member.roleTitle)&&<option value={member.roleTitle}>{member.roleTitle}</option>}
                        {teamProfileRoles.map(title=><option key={title} value={title}>{title}</option>)}
                      </ManloadTeamSelect>
                      <button className="text-button" type="button" title="Remove team member" aria-label={`Remove team member slot ${slot+1}`} onClick={()=>removeManloadTeamSlot(slot)} disabled={saving||Boolean(member.memberId&&manloadTeamDrafts.length===1)}><Trash2 size={13}/></button>
                    </div>}
                  </td>)}
                </tr>
              </tbody>
              <tbody><tr className="manload-column-header">{phaseColumns.map(column=><th key={column.key} scope="col" className={column.allocationMode==="offsiteDays"?"manload-team-start":""} title={column.title}>{column.label}</th>)}</tr>{sections.flatMap((section,sectionIndex)=>[
                <tr className="manload-section-row" key={section.clientKey}><td><button className="text-button manload-add-task-button" type="button" title={`Add task to ${section.section_name}`} aria-label={`Add task to ${section.section_name}`} onClick={()=>addTask(section)} disabled={saving}><Plus size={14}/></button></td><td><input className="manload-phase-name-input" aria-label={`Phase ${section.section_name} name`} value={section.section_name} onChange={event=>updateSection(section.id,"section_name",event.target.value)}/></td><td><span>Phase</span></td><td><input className="manload-phase-duration-input" aria-label={`${section.section_name} duration in days`} type="number" min={0} step={1} value={activePhaseDurationId===section.id?section.duration_days:formatManloadDay(section.duration_days)} onFocus={()=>setActivePhaseDurationId(section.id)} onBlur={()=>setActivePhaseDurationId(null)} onChange={event=>updateSection(section.id,"duration_days",event.target.value)}/></td><td><button className="planning-delete" type="button" title={`Delete ${section.section_name}`} aria-label={`Delete ${section.section_name}`} onClick={()=>deleteSection(section)} disabled={saving}><Trash2 size={13}/></button></td>{phaseColumns.slice(5).map(column=><td key={column.key}/>)}</tr>,...phaseRows.map((row,rowIndex)=>({row,rowIndex})).filter(item=>item.row.sectionId===section.id).map(({row,rowIndex})=><tr key={row.clientKey} className={`${row.dirty?"manload-dirty ":""}${draggingTaskKey===row.clientKey?"manload-dragging ":""}${dragOverTaskKey===row.clientKey?"manload-drag-over":""}`} onDragOver={event=>{if(draggingTaskKey&&draggingTaskKey!==row.clientKey&&phaseRows.find(item=>item.clientKey===draggingTaskKey)?.sectionId===row.sectionId){event.preventDefault();setDragOverTaskKey(row.clientKey);}}} onDrop={event=>{event.preventDefault();dropTask(row.clientKey);}} onDragEnd={finishTaskDrag}>{phaseColumns.map((column,columnIndex)=><td key={column.key} className={`${column.allocationMemberId?"manload-editable-day":"manload-calculated"}${column.allocationMode==="offsiteDays"?" manload-team-start":""}`}>{columnIndex===1?<div className="manload-task-description-cell"><span className="manload-drag-handle" draggable={!saving} title="Drag to reorder task" aria-label={`Drag task ${row.phaseCode||rowIndex+1} to reorder`} onDragStart={event=>{event.dataTransfer.effectAllowed="move";event.dataTransfer.setData("text/plain",String(row.clientKey));setDraggingTaskKey(row.clientKey);}}><GripVertical size={15}/></span><div className="manload-description-field" data-description={row.phaseName}>
                  <textarea rows={1} data-phase-row={rowIndex} data-phase-field={column.key} aria-label={`${column.label}, task ${row.phaseCode||rowIndex+1}`} value={row.phaseName} onChange={event=>updatePhaseCell(rowIndex,column,event.target.value)}/>
                </div><button className="planning-delete" type="button" title={`Delete task ${row.phaseCode||""}`} aria-label={`Delete task ${row.phaseCode||rowIndex+1}`} onClick={()=>deletePhase(row)} disabled={saving}><Trash2 size={13}/></button></div>:column.allocationMemberId?<input data-phase-row={rowIndex} data-phase-field={column.key} aria-label={`${column.title}, ${column.allocationMode}, task ${row.phaseCode||rowIndex+1}`} type={column.type} min={0} step={column.step} value={activeAllocationCell===String(row.clientKey)+"|"+column.key?phaseColumnValue(row,column,sheetMode):formatManloadDay(phaseColumnValue(row,column,sheetMode))} onFocus={()=>setActiveAllocationCell(String(row.clientKey)+"|"+column.key)} onBlur={()=>setActiveAllocationCell(null)} onChange={event=>updatePhaseCell(rowIndex,column,event.target.value)}/>:column.allocationMode?<span className="manload-unassigned-slot"/>:<input data-phase-row={rowIndex} data-phase-field={column.key} aria-label={`${column.label}, task ${row.phaseCode||rowIndex+1}`} type={column.type} readOnly={column.readOnly} onChange={event=>updatePhaseCell(rowIndex,column,event.target.value)} value={column.key==="durationDays"?"":column.key==="mandays"?formatManloadDay(phaseColumnValue(row,column,sheetMode)):phaseColumnValue(row,column,sheetMode)}/>}</td>)}</tr>)
              ])}{phaseRows.map((row,rowIndex)=>row.sectionId?null:<tr key={row.clientKey} className={row.dirty?"manload-dirty":""}>{phaseColumns.map(column=><td key={column.key} className={`${column.allocationMemberId?"manload-editable-day":"manload-calculated"}${column.allocationMode==="offsiteDays"?" manload-team-start":""}`}>{column.allocationMemberId?<input data-phase-row={rowIndex} data-phase-field={column.key} type={column.type} min={0} step={column.step} value={activeAllocationCell===String(row.clientKey)+"|"+column.key?phaseColumnValue(row,column,sheetMode):formatManloadDay(phaseColumnValue(row,column,sheetMode))} onFocus={()=>setActiveAllocationCell(String(row.clientKey)+"|"+column.key)} onBlur={()=>setActiveAllocationCell(null)} onChange={event=>updatePhaseCell(rowIndex,column,event.target.value)}/>:column.allocationMode?<span className="manload-unassigned-slot"/>:<input data-phase-row={rowIndex} data-phase-field={column.key} type={column.type} readOnly={column.readOnly} onChange={event=>updatePhaseCell(rowIndex,column,event.target.value)} value={column.key==="durationDays"?"":column.key==="mandays"?formatManloadDay(phaseColumnValue(row,column,sheetMode)):phaseColumnValue(row,column,sheetMode)}/>}</td>)}</tr>)}{!sections.length&&<tr><td className="manload-empty-row" colSpan={phaseColumns.length}>Import the workbook to load its Phase groups and task rows.</td></tr>}</tbody>
              <tfoot>
                <tr><th/><th>Total</th><th/><th>{formatManloadDay(totalDuration)}</th><th>{totalManDays.toFixed(1)}</th>{phaseColumns.slice(5).map(column=><th key={column.key}>{column.allocationMemberId?phaseRows.reduce((sum,row)=>sum+Number(phaseColumnValue(row,column,sheetMode)||0),0).toFixed(1):""}</th>)}</tr>
                <tr><th colSpan="5"/>{teamHeaderSlots.map((_,slot)=>{const off=phaseColumns[5+slot*2],on=phaseColumns[6+slot*2];const sum=[off,on].reduce((n,column)=>n+(column.allocationMemberId?phaseRows.reduce((s,row)=>s+Number(phaseColumnValue(row,column,sheetMode)||0),0):0),0);return <th key={slot} colSpan="2">{sum.toFixed(1)}</th>;})}</tr>
                <tr><th/><th colSpan="3">% Man loading</th><th>{totalManDays?"100.00%":""}</th>{teamHeaderSlots.map((_,slot)=>{const off=phaseColumns[5+slot*2],on=phaseColumns[6+slot*2];const sum=[off,on].reduce((n,column)=>n+(column.allocationMemberId?phaseRows.reduce((s,row)=>s+Number(phaseColumnValue(row,column,sheetMode)||0),0):0),0);return <th key={slot} colSpan="2">{totalManDays?`${(sum/totalManDays*100).toFixed(2)}%`:""}</th>;})}</tr>
              </tfoot>
            </table></div>
            <div className="planning-actions manload-save-footer"><span className="manload-save-status" role="status">{trackingSaved&&!hasUnsavedWork()&&<><CheckCircle2 size={15}/> Tracking saved</>}</span><button className="primary-button" type="button" onClick={()=>saveManloadWorksheet({includeHeader:true})} disabled={saving}><Save size={14}/>{saving?"Saving...":"Save Tracking"}</button></div>
          </section>
          </fieldset>
          {manloadReadOnly?<section className="panel planning-panel manload-next-step manload-complete-note"><div className="panel-heading"><div><h3>Manload Plan & Tracking complete</h3></div><CheckCircle2 size={20}/></div><div className="planning-actions manload-bottom-actions"><button className="secondary-button" type="button" onClick={()=>setManloadDownloadConfirmOpen(true)}><ArrowDownToLine size={14}/>Export Manload Workbook (.xlsx)</button></div></section>:<section className="panel planning-panel manload-next-step"><div className="panel-heading"><div><h3>Finalize Manload</h3></div></div><div className="planning-actions manload-bottom-actions"><button className="secondary-button" type="button" onClick={()=>setManloadDownloadConfirmOpen(true)}><ArrowDownToLine size={14}/>Export Manload Workbook (.xlsx)</button><button className="primary-button" type="button" onClick={()=>saveManloadWorksheet({includeHeader:true,continueToProposal:true})} disabled={saving||(!canOpenTeamProfile&&!allowedPages.includes("Proposal"))}><CheckCircle2 size={14}/>{saving?"Saving Manload...":canOpenTeamProfile?"Finalize & Continue to Team Profile":"Finalize & Continue to Proposal"}</button></div></section>}

        </>}

        {mode==="proposal"&&allowedPages.includes("Manload")&&workspace.plan&&phaseRows.length>0&&<section className="panel planning-panel">
          <div className="panel-heading"><div><h3>Timeline</h3><p>Set and save the project schedule first. New Proposal drafts use these dates.</p></div></div>
          <div className="planning-form">
            <details className="proposal-extra-exports">
              <summary>Download team documents from Manload</summary>
              <p>These files use the saved Manload team and roles.</p>
              <div className="planning-actions">
                <button className="secondary-button" type="button" disabled={!selectedTeamProfiles.length||templateExporting||saving} onClick={()=>downloadTemplate("org_chart")}><ArrowDownToLine size={14}/> Organization Chart (.pptx)</button>
              </div>
            </details>
            <div className="panel-heading" id="proposal-timeline"><div><h3>Activity schedule</h3><p>Man-days and activities come from Manload; review each date before saving.</p></div></div>
            <div className="planning-grid two">
              <small>Thai calendar · weekends and fixed holidays excluded. Check substitute and special holidays before saving.</small>
              <InputField label="Project start date" type="date" value={timelineStart} onChange={setTimelineStart}/>
              <div className="planning-actions"><button className="primary-button" type="button" disabled={!timelineStart||saving||templateExporting} onClick={buildTimeline}><Sparkles size={14}/> Generate Proposed Timeline</button></div>
            </div>
            {!timelineStart&&<p className="proposal-timeline-note" role="status">Choose a project start date to enable Generate Proposed Timeline. You can also enter activity dates directly in the table.</p>}
            {timelineStart&&timelineIncomplete&&<p className="proposal-timeline-note" role="status">Review the activity dates below. Save Timeline activates after you make a date change; export is available when every activity has valid dates.</p>}
            <small className="planning-help">Suggested schedule: phase duration is treated as Monday–Friday working days. Task effort uses the longest assigned member allocation (or total man-days if no reliable split exists). Extra phase days become buffers. Public holidays are not included. Review before saving; worksheet document dates are not project start dates.</small>
            {timelinePreview&&<div className="planning-gate"><CheckCircle2 size={15}/><div><b>Suggested schedule · {timelinePreview.startDate} to {timelinePreview.endDate}</b><p>{timelinePreview.groups.reduce((sum,g)=>sum+g.durationDays,0)} planned phase working days. Dates are not saved yet.</p></div></div>}
            <div className="planning-table-wrap">
              <table className="planning-table">
                <thead><tr><th>Code</th><th>Activity</th><th>Man-days</th><th>Start date</th><th>End date</th><th>Working days</th></tr></thead>
                <tbody>{sections.flatMap(section=>[<tr className="manload-section-row" key={"timeline-section-"+section.id}><td colSpan={2}><b>{section.section_name}</b></td><td colSpan={4}>Planned duration: {section.duration_days} days</td></tr>,...phaseRows.filter(row=>row.sectionId===section.id).map(row=><tr key={row.id}>
                  <td>{row.phaseCode}</td><td>{row.phaseName}</td><td>{formatManloadDay(timelineTasks.find(t=>t.id===row.id)?.mandays||0)}</td>
                  <td><input type="date" aria-label={`Start date for ${row.phaseCode}`} value={row.startDate} disabled={saving||templateExporting} onChange={event=>changeTimelineDate(row.id,"startDate",event.target.value)}/></td>
                  <td><input type="date" aria-label={`End date for ${row.phaseCode}`} value={row.endDate} disabled={saving||templateExporting} onChange={event=>changeTimelineDate(row.id,"endDate",event.target.value)}/></td>
                  <td>{workingDaysBetween(row.startDate,row.endDate)??"—"}</td>
                </tr>)])}{phaseRows.some(r=>!sections.some(s=>s.id===r.sectionId))&&<tr><td colSpan={6}>Assign ungrouped activities in Manload before generating a schedule.</td></tr>}</tbody>
              </table>
            </div>
            <div className="planning-actions">
              <button className="primary-button" type="button" disabled={saving||!phaseRows.some(row=>row.dirty)||templateExporting} onClick={saveTimeline}><Save size={14}/> Save Timeline</button>
              <button className="secondary-button" type="button" disabled={saving||templateExporting||timelineDirty||timelineIncomplete} onClick={()=>downloadTemplate("timeline")}><ArrowDownToLine size={14}/> Export Project Timeline (.xlsx)</button>
            </div>
          </div>
        </section>}

        {mode==="proposal"&&<section className="panel planning-panel planning-generator">
          <div className="panel-heading"><div><h3>Create Proposal Draft</h3><p>Generate from saved project details, Manload and Timeline. No need to fill the draft fields first; review or edit them only if needed.</p></div><Sparkles size={17}/></div>
          <div className="planning-form">
            <div className="proposal-readiness" aria-label="Proposal readiness">
              <div><span>Manload</span><b>{manloadStatus}</b><small>{selectedTeamProfiles.length} team members · {phaseRows.length} activities</small></div>
              <div><span>Timeline</span><b>{timelineStatus}</b><small>{timelineStart?`Start date · ${timelineStart}`:"Choose a project start date"}</small></div>
              <div><span>Proposal draft</span><b>{visibleDocuments.length?`${visibleDocuments.length} saved`:"Not created yet"}</b><small>{selectedDraft?`${proposalConfirmations} details to confirm`:"Generated from saved project data"}</small></div>
            </div>
            {workspace.plan&&phaseRows.length>0&&(timelineDirty||timelineIncomplete)&&<p className="proposal-timeline-note">
              {timelineDirty?"Save the updated schedule to use it in the new draft.":"Some activities need valid dates for a complete Timeline."}{" "}
              {allowedPages.includes("Manload")&&<a href="#proposal-timeline">Go to Timeline</a>}
            </p>}
            <div className="planning-actions">
              {proposalBlocker&&<span>{proposalBlocker}</span>}
              <button className="primary-button" type="button" onClick={generateDocument} disabled={Boolean(proposalBlocker)||generating||saving}><Sparkles size={14}/>{generating?"Creating draft…":"Create Proposal Draft"}</button>
            </div>
          </div>
        </section>}

        {mode==="proposal"&&<section className="panel planning-panel proposal-review-panel">
          <div className="panel-heading"><div><h3>Proposal Drafts</h3><p>Review and download a saved revision.</p></div><span className="planning-count">{visibleDocuments.length} drafts</span></div>
          {!visibleDocuments.length?<div className="empty-state planning-empty"><FileText size={22}/><b>No Proposal draft yet</b><span>Use Create Proposal Draft above. Project details, Manload and saved Timeline will be filled automatically; only facts missing from the source need confirmation.</span></div>:<div className="planning-doc-list">
            {visibleDocuments.length>1&&<label className="proposal-revision-select">
              <span>Saved revision</span>
              <select value={selectedProposal.id} disabled={proposalSavingId!==null} onChange={event=>{
                setSelectedProposalId(Number(event.target.value));
                setProposalFeedback(null);
              }}>
                {visibleDocuments.map(d=><option key={d.id} value={d.id}>{proposalTimestamp(d.created_at)} · {d.review_status} · {documentLabels[d.document_type]}{dirtyProposalIds.includes(d.id)?" · Unsaved":""}</option>)}
              </select>
            </label>}
            {[selectedProposal].map(d=><article className="planning-document" key={d.id}>
            <div className="planning-document-heading"><div><small>{documentLabels[d.document_type]} · {proposalTimestamp(d.created_at)}</small><h4 tabIndex={-1} ref={d.id===generatedProposalId?proposalDraftHeading:null}>{d.title}</h4></div><span className={`planning-state ${d.review_status==="Issued"?"approved":"pending"}`}>{d.review_status}</span></div>
            {d.review_status==="Issued"&&<p>Issued revisions are read-only. Create a new draft to make changes.</p>}
            {d.review_status==="Reviewed"&&proposalConfirmations>0&&<p role="alert">Complete {proposalConfirmations} pending fields before issuing.</p>}
            {d.document_type==="proposal"&&readProposalDraft(d.content_markdown)?(()=>{
              const proposal=readProposalDraft(d.content_markdown);
              const canEdit=d.review_status!=="Issued"&&(d.created_by===userId||canReview);
              const busy=proposalSavingId===d.id;
              const dirty=dirtyProposalIds.includes(d.id);
              const stale=isStaleProposal(proposal);
              const needsSchedule=proposal.snapshotVersion===1&&proposal.fields.some(field=>field.id.startsWith("task-")&&!(workingDaysBetween(field.startDate,field.endDate)>0));
              const downloads=[["docx","Download Word"]];
              return <div className="proposal-editor">
                {(needsSchedule||stale)&&<div className="proposal-review-note">
                  <AlertCircle size={16}/>
                  <span>{needsSchedule?"Timeline dates are incomplete. Save the schedule and create a new draft.":"The saved plan has changed. Create a new draft to use the latest data."}</span>
                  {needsSchedule&&allowedPages.includes("Manload")&&workspace.plan&&phaseRows.length>0&&<a href="#proposal-timeline">Open Timeline</a>}
                </div>}
                <ProposalReviewFields draft={proposal} readOnly={!canEdit||busy} onChange={(fieldId,value)=>{
                  updateProposalField(d.id,fieldId,value);
                  setProposalFeedback(null);
                  setDirtyProposalIds(ids=>ids.includes(d.id)?ids:[...ids,d.id]);
                }}/>
                <div className="proposal-action-bar">
                  <div className="proposal-action-status" role={proposalFeedback?.error?"alert":"status"}>
                    {proposalFeedback?.message||(busy?"Preparing your draft…":dirty?"Unsaved changes":"Ready to download. Confirm highlighted details before issue.")}
                  </div>
                  <div className="planning-actions">
                    {canEdit&&<button className="secondary-button" type="button" onClick={()=>saveProposalDocument(d.id)} disabled={busy||!dirty}><Save size={14}/>{busy?"Working…":"Save draft"}</button>}
                    {downloads.map(([format,label],index)=>{
                      const className=index===0?"primary-button":"secondary-button";
                      const save=canEdit&&dirty;
                      const actionLabel=save?"Save & download Word":label;
                      return <button key={format} className={className} type="button" disabled={busy||(d.review_status!=="Issued"&&(stale||timelineDirty||needsSchedule))} onClick={()=>saveProposalDocument(d.id,{download:format,save})}>
                        <ArrowDownToLine size={14}/>{actionLabel}
                      </button>;
                    })}
                  </div>
                </div>
              </div>;
            })():<pre>{d.content_markdown}</pre>}
            <div className="planning-actions">{!readProposalDraft(d.content_markdown)&&<button className="secondary-button" onClick={()=>downloadDocument(d)}><ArrowDownToLine size={14}/> Download draft text (.md)</button>}{!readProposalDraft(d.content_markdown)&&documentExportFormats[d.document_type]&&<a className="secondary-button" href={`/api/planning/documents/${d.id}/export/${documentExportFormats[d.document_type]}`}><ArrowDownToLine size={14}/> Export .{documentExportFormats[d.document_type]}</a>}{canReview&&d.review_status==="Draft"&&<button className="secondary-button" disabled={dirtyProposalIds.includes(d.id)||proposalSavingId===d.id} onClick={()=>updateDocumentStatus(d,"Reviewed")}><CheckCircle2 size={14}/> Mark reviewed</button>}{canReview&&d.review_status==="Reviewed"&&<button className="primary-button" disabled={dirtyProposalIds.includes(d.id)||proposalSavingId===d.id} onClick={()=>updateDocumentStatus(d,"Issued")}><Check size={14}/> Mark issued</button>}</div>
          </article>)}</div>}
        </section>}

        {mode==="proposal"&&allowedPages.includes("Kick-off")&&<div className="planning-actions proposal-next-step">
          <button className="secondary-button" type="button" disabled={saving||generating||proposalSavingId!==null} onClick={async()=>{
            if(await confirmDiscard())navigate("Kick-off",projectId);
          }}>Continue to Kick-off</button>
        </div>}

        {mode==="kickoff"&&<>
          <section className="panel planning-panel kickoff-panel">
            <div className="panel-heading"><div><h3>Kick-off</h3><p>Download PowerPoint from the saved project plan. Colab AI suggests milestones for Conditions of Delivery.</p></div></div>
            <div className="kickoff-content">
              <div className="kickoff-project-summary">
                <div><small>Project</small><b>{workspace.project?.name||"Project name not set"}</b></div>
                <div><small>Customer · Project code</small><b>{workspace.project?.client||"Customer not set"} · {workspace.project?.project_code||workspace.project?.id||projectId}</b></div>
                <div><small>Planned work</small><b>{phaseRows.length} activities · {sections.length} phase groups · {totalManDays} Man-days</b></div>
                <div><small>Schedule</small><b>{kickoffDatesComplete?`${kickoffDateRange[0]} to ${phaseRows.map(row=>row.endDate).filter(Boolean).sort().at(-1)}`:"Dates need review"}</b></div>
                <div><small>Assigned team</small><b>{selectedTeamProfiles.length} {selectedTeamProfiles.length===1?"member":"members"}</b></div>
              </div>
              <div className="kickoff-readiness" aria-label="Kick-off readiness">
                <h4>Before you create the presentation</h4>
                <div className="kickoff-readiness-grid">{kickoffChecks.checks.map(check=><div className={`kickoff-readiness-item ${check.ready?"is-ready":"is-blocked"}`} key={check.id}>
                  {check.ready?<CheckCircle2 size={17}/>:<AlertCircle size={17}/>}
                  <div><b>{check.label}</b><span>{check.detail}</span></div>
                </div>)}</div>
              </div>
              <div className="planning-actions kickoff-primary-actions">
                <span role={kickoffChecks.ready?"status":"alert"}>{kickoffChecks.ready?(kickoffHasScope?"Ready · review the PowerPoint before sharing.":"You can download a draft. Add the project’s Scope of Work in Manload before sharing it."):kickoffChecks.blocker?.detail}</span>
                {kickoffChecks.ready&&!kickoffHasScope&&allowedPages.includes("Manload")&&<button className="secondary-button" type="button" onClick={()=>navigate("Manload",projectId)}>Open Manload</button>}
                {!kickoffChecks.ready&&allowedPages.includes(kickoffChecks.blocker?.nextPage)&&<button className="secondary-button" type="button" onClick={()=>navigate(kickoffChecks.blocker.nextPage,projectId)}>Open {kickoffChecks.blocker.nextPage}</button>}
                <button className="primary-button" type="button" disabled={!kickoffChecks.ready||templateExporting||saving} onClick={()=>downloadTemplate("kickoff")}><ArrowDownToLine size={14}/> {templateExporting?"Preparing...":"Generate and Download Kick-off (.pptx)"}</button>
              </div>
            </div>
          </section>
          {allowedPages.includes("Audit Plan")&&<div className="planning-actions kickoff-next-step">
            <span>After reviewing the Kick-off presentation, continue to Audit Plan.</span>
            <button className="secondary-button" type="button" onClick={()=>navigate("Audit Plan",projectId)}>Continue to Audit Plan</button>
          </div>}
        </>}
      </>}
    </>}
    {clearDaysScope&&<ActionDialog
      title="Clear Manload allocations and names?"
      description="Team member names and allocated Man-days will be cleared from the saved worksheet."
      confirmLabel="Clear allocations and names" busyLabel="Clearing…" icon={Eraser} busy={clearingDays}
      intent="danger" error={clearDaysError} onConfirm={confirmClearDays}
      onClose={()=>{setClearDaysScope(null);setClearDaysError("");}}
    />}
    {clearHeaderOpen&&<ActionDialog
      title="Clear Manload header fields?" description="The saved Manload header fields will be emptied."
      confirmLabel="Clear header fields" busyLabel="Clearing…" icon={Eraser} busy={clearingHeader}
      intent="danger" error={clearHeaderError} onConfirm={confirmClearHeader}
      onClose={()=>{setClearHeaderOpen(false);setClearHeaderError("");}}
    />}
    {manloadDownloadConfirmOpen&&<ActionDialog
      title="Download Manload workbook?"
      description={manloadReadOnly?"Download the saved Manload workbook.":"Your latest Manload changes will be saved before downloading the workbook."}
      confirmLabel="Download XLSX" busyLabel="Preparing…" icon={ArrowDownToLine} busy={saving||templateExporting}
      onConfirm={confirmManloadDownload} onClose={()=>setManloadDownloadConfirmOpen(false)}
    />}
  </section>;
}
