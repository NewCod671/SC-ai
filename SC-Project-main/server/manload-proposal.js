import { isProposalFieldEditable } from "../shared/proposal.js";
import { organizationFigure, kickoffOrganizationLayout, timelineFigure } from "./proposal-figures.js";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { finalizeProposalContents, TECHNICAL_PROPOSAL_TEMPLATE } from "./proposal-template.js";

const number = n => Number.isFinite(Number(n)) ? Math.round(Number(n)*10000)/10000 : 0;
const effortText = n => number(n)+" man-day"+(Number(n)===1?"":"s");
const unknown = "[TO BE CONFIRMED]";
export const proposalSchema = "ecq-technical-proposal/v2";
const mapRevision = "83579104ce2c5a3c86b66de4112a245cdb4ddf4abdaec5fedb099a896035e3bb";
const proposedDeliverables = [
  [/kick.?off/i,"Kick-off presentation and project plan"],[/gap (?:analysis|assessment)/i,"Gap analysis report against the applicable ISO/IEC 27001 requirements"],
  [/policies.*procedures/i,"Reviewed ISMS policies and procedures"],[/risk (?:workshop|assessment)/i,"Information security risk assessment report and risk treatment plan"],
  [/business continuity/i,"Business continuity exercise scenario and test record"],[/internal audit report/i,"Internal audit report and corrective action register"],
  [/management review/i,"Management review minutes"],[/corrective action.*external/i,"External audit corrective action record"],
  [/clos(?:e|ing) meeting/i,"Closing meeting minutes and agreed follow-up actions"]
];
function suggestedDeliverables(tasks) {
  return [...new Set(tasks.filter(task=>task.phase_name?.trim()).map(task=>{
    const deliverable=proposedDeliverables.find(([pattern])=>pattern.test(task.phase_name))?.[1]||("Record of work performed for "+task.phase_name.trim());
    return `${task.phase_code} — ${deliverable}`;
  }))].join("\n");
}

export function proposalPreparer(plan = {}, reportProfile = {}) {
  const saved = String(plan.prepared_by || "").trim();
  return String(reportProfile.displayName || "").trim() || (saved && !saved.includes("@") ? saved : unknown);
}

export function manloadProposal(project, plan, sections, tasks, team, totals, now = new Date()) {
  const fields = [];
  function add(id, section, label, value) {
    const text = String(value ?? "").trim() || unknown;
    fields.push({ id, section, label, value: text, originalValue: text });
  }
  const scope = (totals.worksheet === "offsiteSheet" ? plan.offsite_scope : plan.onsite_scope) || project.scope_of_work;
  add("client","Project","Customer",plan.manload_customer_name || project.client);
  add("code","Project","Project code",plan.manload_project_code || project.project_code || project.id);
  add("project-name","Project","Project name",plan.manload_project_name || project.name || project.service_name);
  add("service","Project","Service",plan.manload_service_name || project.service_name);
  add("revision","Project","Revision",plan.proposal_revision || "1.0");
  add("date","Project","Proposal date",now.toLocaleDateString("en-GB",{timeZone:"Asia/Bangkok",day:"numeric",month:"long",year:"numeric"}));
  add("author","Project","Prepared by",plan.prepared_by);
  add("reviewer","Project","Reviewed by",plan.proposal_reviewer_name);
  add("approver","Project","Approved by",plan.proposal_approver_name);
  for(const [key,label] of Object.entries({name:"Contact name",role:"Contact role",phone:"Contact phone",email:"Contact email"})) add("contact-"+key,"Key contact",label,plan["proposal_contact_"+key]);
  add("worksheet","Schedule","Manload worksheet","Manload Plan & Tracking");
  add("scope","Scope","Scope of work",scope);
  for (const [key,label] of Object.entries({in_scope_departments:"Departments",in_scope_headcount:"People in scope",primary_storage:"Primary storage",third_parties:"Third parties",communications_language:"Communication",document_language:"Documentation"})) {
    const sharedLanguage=String(scope||"").match(/\bcommunications? and documents? (?:are |shall be |will be )?in (English|Thai)\b/i)?.[1];
    const value=plan[key] || (["communications_language","document_language"].includes(key)?sharedLanguage:"");
    if(String(value??"").trim()) add("scope-"+key,"Scope",label,value);
  }
  add("effort","Schedule","Planned duration and effort",number(totals.durationDays)+" days / "+effortText(totals.mandays)+" ("+number(totals.onsiteDays)+" onsite, "+number(totals.offsiteDays)+" offsite)");
  team.filter(m=>m.display_name?.trim()).forEach((m,i)=>{add("member-"+i,"Team",m.role_title || unknown,m.display_name);if(m.responsibilities)fields.at(-1).responsibilities=m.responsibilities;});
  const groups = [...sections];
  if(tasks.some(t=>!sections.some(s=>s.id===t.section_id))) groups.push({id:null,section_name:"Other activities"});
  groups.forEach((s,i)=>{
    const rows=tasks.filter(t=>s.id===null?!sections.some(item=>item.id===t.section_id):t.section_id===s.id);
    add("phase-"+i,"Phases",s.section_name,(s.duration_days??unknown)+" days / "+effortText(rows.reduce((n,t)=>n+number(t.mandays),0)));
    fields.at(-1).durationDays=s.duration_days??null;
    rows.forEach((t,j)=>{
      add("task-"+i+"-"+j,s.section_name,t.phase_code,[t.phase_name,effortText(t.mandays),t.start_date,t.end_date,t.responsible_members].filter(Boolean).join(" · "));
      Object.assign(fields.at(-1),{activity:t.phase_name,mandays:number(t.mandays),onsiteDays:number(t.onsite_days),offsiteDays:number(t.offsite_days),startDate:t.start_date||"",endDate:t.end_date||"",workingDays:t.workingDays??null,responsibleMembers:t.responsible_members||"",paymentTerms:t.payment_terms||""});
    });
  });
  add("outputs","Deliverables","Proposed deliverables",plan.deliverables || suggestedDeliverables(tasks));
  add("terms","Commercial","Payment terms",plan.payment_terms || tasks.filter(t=>t.payment_terms?.trim()).map(t=>t.phase_code+" — "+t.payment_terms).join("\n"));
  return {schema:proposalSchema,snapshotVersion:1,fields,generatedAt:now.toISOString()};
}

export async function exportManloadProposal(fields) {
  const zip=await JSZip.loadAsync(await fs.readFile(TECHNICAL_PROPOSAL_TEMPLATE));
  const xml=await zip.file("word/document.xml").async("string");
  // Positions below belong to the firm's V6.0 template. Reject a changed layout before replacing any region.
  if(createHash("sha256").update(xml).digest("hex")!==mapRevision)throw Error("The Technical Proposal template changed. Review its field map before exporting.");
  const doc=new DOMParser().parseFromString(xml,"application/xml");
  const all=(n,tag)=>Array.from(n.getElementsByTagName("w:"+tag));
  const body=all(doc,"body")[0], blocks=Array.from(body.childNodes).filter(n=>n.nodeType===1), paras=all(body,"p");
  const originalBookmarks=new Map(all(body,"bookmarkStart").map(n=>[n.getAttribute("w:id"),n.cloneNode(true)]));
  const ns=body.namespaceURI;
  const values=new Map(fields.map(f=>[f.id,f.value]));
  const get=id=>values.get(id)||unknown;
  const remove=n=>n.parentNode.removeChild(n);
  const scopeLanguage=get("scope").match(/\bcommunications? and documents? (?:are |shall be |will be )?in (English|Thai)\b/i)?.[1];
  const worksheet=values.get("worksheet");
  const effort=(worksheet?worksheet+" · ":"")+get("effort").replace(/\b1 man-days\b/g,"1 man-day");
  const parsedDate=new Date(get("date"));
  const statusDate=Number.isNaN(parsedDate.getTime())?get("date"):`${parsedDate.getDate()}/${parsedDate.getMonth()+1}/${parsedDate.getFullYear()}`;
  const group=prefix=>fields.filter(f=>f.id.startsWith(prefix));
  function write(p,value,highlightValues=[]){
    const textRuns=all(p,"r").filter(run=>all(run,"t").some(text=>text.textContent));
    const keepTemplateYellow=textRuns.length>0&&textRuns.every(run=>all(run,"highlight").some(mark=>mark.getAttribute("w:val")==="yellow"));
    const baseProperties=all(p,"rPr")[0]?.cloneNode(true);
    for(const child of Array.from(p.childNodes))if(child.nodeName!=="w:pPr")p.removeChild(child);
    for(const h of all(p,"highlight"))h.parentNode.removeChild(h);
    const writeRun=(text,{highlight=false,breakOnly=false}={})=>{
      const run=doc.createElementNS(ns,"w:r");
      const props=baseProperties?.cloneNode(true)||(highlight||keepTemplateYellow?doc.createElementNS(ns,"w:rPr"):null);
      if(props){
        all(props,"highlight").forEach(remove);
        if(highlight||keepTemplateYellow){
          const marker=doc.createElementNS(ns,"w:highlight");
          marker.setAttributeNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main","w:val","yellow");
          props.appendChild(marker);
        }
        run.appendChild(props);
      }
      if(breakOnly)run.appendChild(doc.createElementNS(ns,"w:br"));
      else{
        const t=doc.createElementNS(ns,"w:t");t.setAttribute("xml:space","preserve");t.appendChild(doc.createTextNode(text));run.appendChild(t);
      }
      p.appendChild(run);
    };
    const markers=[...new Set([unknown,...highlightValues.map(value=>String(value||"")).filter(Boolean)])];
    const escapeRegExp=value=>value.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
    const markerPattern=new RegExp(`(${markers.map(escapeRegExp).join("|")})`,"g");
    String(value).split(/\r?\n/).forEach((line,lineIndex)=>{
      if(lineIndex)writeRun("",{breakOnly:true});
      for(const part of line.split(markerPattern)){
        if(part)writeRun(part,{highlight:part===unknown||highlightValues.some(value=>String(value||"")===part)});
      }
    });
  }
  function replace(start,end,nodes){
    for(const n of nodes)body.insertBefore(n,blocks[start]);
    for(let i=start;i<=end;i++)body.removeChild(blocks[i]);
  }
  function paragraph(text,templateIndex=23){
    const p=blocks[templateIndex].cloneNode(true);write(p,text);return p;
  }
  function table(headers,rows,block=149){
    const tbl=blocks[block].cloneNode(true),[head,prototype]=all(tbl,"tr");
    for(const row of all(tbl,"tr"))tbl.removeChild(row);
    for(const [i,values] of [headers,...rows].entries()){
      const row=(i===0?head:prototype).cloneNode(true);
      if(i>0)for(const height of all(all(row,"trPr")[0]||row,"trHeight"))remove(height);
      all(row,"tc").forEach((cell,j)=>{
        const [p,...extra]=all(cell,"p");
        extra.forEach(n=>cell.removeChild(n));write(p,values[j]??"");
      });tbl.appendChild(row);
    }
    return tbl;
  }
  for(const [i,v] of [[6,get("author")],[8,get("author")],[13,"FOR "+get("client")],[18,"FOR "+get("client")],[14,get("code")+" – Technical Proposal"],[19,get("code")+" – Technical Proposal"],[15,get("service")],[20,get("service")],[16,"Version "+get("revision")],[21,"Version "+get("revision")],[17,"Date: "+get("date")],[22,"Date: "+get("date")]])write(paras[i],v);
  const status=all(blocks[10],"tr");
  status.slice(2).forEach(n=>n.parentNode.removeChild(n));
  all(status[1],"tc").forEach((c,i)=>write(all(c,"p")[0],[get("revision"),statusDate,"Initial Version",get("author"),get("reviewer"),get("approver")][i]));
  const phases=group("phase-"),tasks=group("task-"),team=group("member-");
  const pairs=items=>items.map(f=>[f.label,f.value]);
  const roster=team.length?pairs(team):[["Pending assignment",unknown]];
  const taskName=t=>t.value.split(" · ")[0];
  const taskDays=t=>t.value.replace(/\b1 man-days\b/g,"1 man-day");
  // Reuse the reference activity wording only when the saved activity matches the reference title.
  const normalize=s=>String(s||"").toLowerCase().replace(/[^a-z0-9]/g,"");
  const referenceActivities=[];
  for(const idx of [92,95,99,103]){
    for(const row of all(blocks[idx],"tr").slice(2)){
      const cell=all(row,"tc")[1];
      if(!cell)continue;
      const text=all(cell,"p").map(p=>all(p,"t").map(t=>t.textContent).join("")).join(" ").trim();
      let title="";
      if(text.endsWith(")")){let depth=0;for(let i=text.length-1;i>=0;i--){if(text[i]===")")depth++;else if(text[i]==="("&&--depth===0){title=text.slice(i+1,-1);break;}}}
      if(title)referenceActivities.push({title,text});
    }
  }
  const activityText=t=>{
    const name=taskName(t),key=normalize(name);
    const aliases={externalauditsupport:"externalauditstage",correctiveactionexternalaudit:"correctiveaction"};
    const match=referenceActivities.find(a=>normalize(a.title)===(aliases[key]||key));
    const text=match?.text.replace(/, with bi-weekly meetings to monitor progress and provide updates/i,"");
    return text?text+"\n"+taskDays(t):taskDays(t);
  };
  replace(18,18,[table(["Required Requirement","Bidder Qualification","Reference Document"],tasks.map(t=>[taskName(t),"Planned",t.section+" · "+t.label]),18)]);
  write(blocks[22],"On "+get("date")+", E-CQURITY received requirements from "+get("client")+" regarding Security Compliance.",[get("date"),get("client")]);
  write(blocks[23],"The following items outline the scope of the Security Compliance project based on the scope of work provided by the client.");
  const scopeFields=pairs(group("scope-"));
  if(scopeLanguage && !values.has("scope-communications_language"))scopeFields.push(["Communication",scopeLanguage]);
  const scopeCell=all(blocks[24],"tc")[2],scopeParas=all(scopeCell,"p");
  const rawScopeItems=String(values.get("scope")||"").split(/\r?\n/).map(line=>line.replace(/^\s*(?:[-•*]\s*|\d+[.)]\s*)/,"").trim()).filter(Boolean);
  const scopeItems=rawScopeItems.length?rawScopeItems:scopeFields.map(([label,value])=>label+": "+value);
  const scopeTemplateParagraph=scopeParas.at(-1)?.cloneNode(true);
  const scopeRow=all(blocks[24],"tr")[1];
  for(const height of all(all(scopeRow,"trPr")[0]||scopeRow,"trHeight"))remove(height);
  for(let i=0;i<scopeItems.length;i++){
    const paragraph=scopeParas[i]||scopeTemplateParagraph.cloneNode(true);
    if(!scopeParas[i])scopeCell.appendChild(paragraph);
    write(paragraph,scopeItems[i]);
  }
  scopeParas.slice(scopeItems.length).forEach(remove);
  const solutionSummary=[
    "The project scope is described in the In Scope System table above.",
    `The Manload includes ${tasks.length} activit${tasks.length===1?"y":"ies"} across ${phases.length} phase group${phases.length===1?"":"s"}.`,
    `Planned effort: ${effort}.`
  ];
  replace(27,30,[paragraph(get("service"),27),...solutionSummary.map((text,index)=>paragraph(text,28+index))]);
  replace(36,37,[paragraph("ECQ provides consulting support. Certification decisions are made by the certification body.")]);
  replace(51,51,[paragraph("Proposal validity is subject to confirmation.",51)]);
  replace(54,54,[paragraph("Service provider: E-CQURITY (THAILAND) Co., Ltd. Client: "+get("client")+".",54)]);
  replace(57,60,[paragraph("Service levels and meeting frequency are subject to agreement."),paragraph("Payment terms: "+get("terms"))]);
  write(blocks[111],"By taking a systematic approach to managing a security assessment project, as shown in Figure 2, ECQ helps ensure accuracy and a high standard of deliverables. Figure 2 illustrates ECQ’s project-management steps. Delivery will follow the phase groups, activities, schedule and effort shown in the Manload.");
  write(blocks[63],"The client shall contact the following key people for business or technical-related clarifications of this proposal.");
  const contacts=[...roster];
  if(get("contact-name")!==unknown&&!contacts.some(([,name])=>name===get("contact-name")))contacts.unshift([get("contact-role"),get("contact-name")]);
  replace(64,81,contacts.flatMap(([role,name])=>{
    const card=blocks[64].cloneNode(true);
    const rows=all(card,"tr");
    write(all(rows[0],"p")[0],role);
    write(all(rows[1],"p")[1],name);
    for(const [i,row] of rows.slice(2).entries())write(all(row,"p")[1],name===get("contact-name")?get(i===0?"contact-phone":"contact-email"):unknown);
    return [card,paragraph("")];
  }));
  replace(91,105,phases.flatMap(f=>{
    const index=f.id.slice(6),title=blocks[91].cloneNode(true);write(title,f.label);
    const tbl=blocks[92].cloneNode(true),[heading,summary,prototype,...others]=all(tbl,"tr");
    write(all(summary,"p")[0],f.value.replace(/\b1 man-days\b/g,"1 man-day"));
    for(const height of all(all(summary,"trPr")[0]||summary,"trHeight"))remove(height);
    for(const row of [prototype,...others])remove(row);
    for(const task of group("task-"+index+"-")){
      const row=prototype.cloneNode(true),cells=all(row,"tc");
      write(all(cells[0],"p")[0],task.label);write(all(cells[1],"p")[0],activityText(task));tbl.appendChild(row);
    }
    return [title,tbl,paragraph("")];
  }));
  write(all(blocks[107],"p")[1],"Any additional services and the selection of a certification body are subject to separate agreement.");
  // Keep every cell structurally valid, even when optional deliverables are removed.
  for(const p of all(blocks[107],"p").slice(2)) {
    const cell=p.parentNode;
    if(cell.nodeName==="w:tc"&&Array.from(cell.childNodes).filter(n=>n.nodeName==="w:p").length===1)write(p,"");
    else remove(p);
  }
  const figureRels="word/_rels/document.xml.rels";
  const rels=new DOMParser().parseFromString(await zip.file(figureRels).async("string"),"application/xml");
  function figure(index,image,alt){
    const picture=blocks[index],embed=picture.getElementsByTagName("a:blip")[0].getAttribute("r:embed");
    const relation=Array.from(rels.documentElement.childNodes).find(n=>n.getAttribute?.("Id")===embed);
    const old=relation.getAttribute("Target"),target=old.replace(/\.emf$/i,".png");
    relation.setAttribute("Target",target);
    if(old!==target)zip.remove("word/"+old);
    zip.file("word/"+target,image.bytes);
    for(const crop of Array.from(picture.getElementsByTagName("a:srcRect")))crop.parentNode.removeChild(crop);
    const extent=picture.getElementsByTagName("wp:extent")[0],inner=picture.getElementsByTagName("a:ext");
    const scale=Math.min(Number(extent.getAttribute("cx"))/image.width,4950000/image.height);
    for(const box of [extent,...Array.from(inner).filter(n=>n.hasAttribute("cx"))]){
      box.setAttribute("cx",String(Math.round(scale*image.width)));box.setAttribute("cy",String(Math.round(scale*image.height)));
    }
    picture.getElementsByTagName("wp:docPr")[0].setAttribute("descr",alt);
  }
  figure(139,organizationFigure(team.map(m=>({...m,label:m.label.replace(/\s+level\s+\d+$/i,"")})),kickoffOrganizationLayout),"Project organization chart: "+team.map(m=>m.label+" — "+m.value).join("; "));
  figure(153,timelineFigure(phases,tasks),tasks.some(t=>t.startDate&&t.endDate)?"Project timeline: "+tasks.map(t=>t.label+" — "+t.activity+" — "+(t.startDate||"TBC")+" to "+(t.endDate||"TBC")).join("; "):"Indicative phase sequence: "+phases.map(p=>p.label+" — "+p.value).join("; "));
  zip.file(figureRels,new XMLSerializer().serializeToString(rels));
  replace(149,149,[table(["Person in charge","Roles and Responsibilities"],roster.map(([role,name])=>[
    name+" — "+role,team.find(m=>m.value===name&&m.label===role)?.responsibilities || tasks.filter(t=>(t.responsibleMembers??t.value.split(" · ").at(-1)).split(/,\s*/).includes(name)).map(t=>t.label+" "+taskName(t)).join("\n") || "No task allocation recorded in the Manload."
  ]))]);
  write(blocks[154],"Remark: This is a tentative schedule and is subject to change. "+effort);
  replace(158,167,[paragraph("Collect scope records and supporting evidence for the activities listed in the Manload.")]);
  replace(174,174,[paragraph("The project team listed above will deliver the planned activities for "+get("client")+".")]);
  write(blocks[180],"ECQ deliverables below use saved project inputs or are proposed from the activities recorded in Manload:");
  replace(181,181,[table(["Topic","Detail"],get("outputs")!==unknown?[["Proposed deliverables",get("outputs")]]:phases.map(f=>{
    const titles=group("task-"+f.id.slice(6)+"-").map(taskName);
    const outputs=proposedDeliverables.filter(([pattern])=>titles.some(t=>pattern.test(t))).map(([,name])=>name);
    return [f.label,outputs.join("\n") || "Outputs to be confirmed for this phase."];
  }),181)]);
  replace(185,190,[paragraph("Restrict access to engagement records to authorized participants. Confirm retention and disposal arrangements with the client.")]);
  replace(195,199,[paragraph("Follow up on actions recorded in the Manload. Agree any additional support separately.")]);
  // Restore bookmarks whose other endpoint was removed with a replaced paragraph.
  // Use the surviving endpoint in the original heading instead of deleting TOC targets.
  const starts=new Map(all(body,"bookmarkStart").map(n=>[n.getAttribute("w:id"),n]));
  const ends=new Map(all(body,"bookmarkEnd").map(n=>[n.getAttribute("w:id"),n]));
  for(const [id,end] of ends)if(!starts.has(id)){
    const start=originalBookmarks.get(id);
    if(start)end.parentNode.insertBefore(start,end);
    else remove(end);
  }
  for(const [id,start] of starts)if(!ends.has(id)){
    const end=doc.createElementNS(ns,"w:bookmarkEnd");
    end.setAttributeNS(ns,"w:id",id);
    start.parentNode.insertBefore(end,start.nextSibling);
  }
  // DOCX requires each table cell to end in a paragraph, including empty cells.
  for(const cell of all(body,"tc")){
    const last=Array.from(cell.childNodes).filter(n=>n.nodeType===1).at(-1);
    if(last?.nodeName!=="w:p")cell.appendChild(doc.createElementNS(ns,"w:p"));
  }
  // Word generates its own optional editing identifiers for cloned paragraphs.
  for(const p of all(body,"p")) {
    p.removeAttribute("w14:paraId");
    p.removeAttribute("w14:textId");
  }
  // Let the short closing subsections flow instead of forcing a page for each.
  for(const index of [168,178,183,193])for(const br of all(blocks[index],"br"))if(br.getAttribute("w:type")==="page")remove(br);
  const serializer=new XMLSerializer();
  assertProposalDocumentStructure(doc);
  zip.file("word/document.xml",serializer.serializeToString(doc));
  return finalizeProposalContents(zip);
}


// Preserve the source snapshot and accept only edits to explicitly editable fields.
export function mergeManloadProposalEdits(current,edited){
  if(current?.snapshotVersion!==1)return edited;
  if(edited.schema!==current.schema||edited.fields.length!==current.fields.length)throw Error("Generate a new Proposal to change the saved Manload fields.");
  const byId=new Map(edited.fields.map(f=>[f.id,f]));
  return {...current,fields:current.fields.map(field=>{
    const next=byId.get(field.id);
    if(!next||(!isProposalFieldEditable(current,field)&&field.value!==next.value))throw Error("Edit the Manload and generate a new Proposal to change source fields.");
    return isProposalFieldEditable(current,field)?{...field,value:next.value.trim()||unknown}:field;
  })};
}

export function proposalSnapshotData(draft){
  if(draft?.snapshotVersion!==1)throw Error("Generate a new Technical Proposal before downloading the synchronized Proposal Pack.");
  const fields=draft.fields,get=id=>fields.find(f=>f.id===id)?.value||"";
  const groups=fields.filter(f=>f.id.startsWith("phase-"));
  const team=fields.filter(f=>f.id.startsWith("member-")).map((f,i)=>({id:i+1,display_name:f.value,role_title:f.label}));
  const phases=fields.filter(f=>f.id.startsWith("task-")).map(f=>({
    section_id:Number(f.id.split("-")[1])+1,phase_code:f.label,phase_name:f.activity,
    mandays:f.mandays,onsite_days:f.onsiteDays,offsite_days:f.offsiteDays,start_date:f.startDate,end_date:f.endDate,responsible_members:f.responsibleMembers,payment_terms:f.paymentTerms
  }));
  const sections=groups.map((f,i)=>({id:i+1,section_name:f.label,duration_days:f.durationDays}));
  return {project:{id:get("code"),name:get("project-name")||get("service"),client:get("client")},plan:{manload_customer_name:get("client"),manload_project_code:get("code"),manload_service_name:get("service"),proposal_revision:get("revision"),prepared_by:get("author"),delivery_mode:get("worksheet")==="M-Offsite"?"Offsite":"Onsite",in_scope_departments:get("scope-in_scope_departments")},brief:{service_name:get("service"),project_scope:get("scope")},team,phases,sections};
}

export async function exportProposalPack(draft){
  const data=proposalSnapshotData(draft);
  const {exportPlanningProjectDocument}=await import("./documents.js");
  const [proposal,org,timeline]=await Promise.all([
    exportManloadProposal(draft.fields),exportPlanningProjectDocument("org_chart",data),exportPlanningProjectDocument("timeline",data)
  ]);
  const zip=new JSZip();
  zip.file("2.1 Technical Proposal.docx",proposal);
  zip.file("2.2 Organization Chart.pptx",org.buffer);
  zip.file("2.3 Timeline.xlsx",timeline.buffer);
  return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
}

// Fail closed before downloading an invalid Word document.
export function assertProposalDocumentStructure(doc){
  const all=(tag)=>Array.from(doc.getElementsByTagName("w:"+tag));
  for(const cell of all("tc")){
    const last=Array.from(cell.childNodes).filter(n=>n.nodeType===1).at(-1);
    if(last?.nodeName!=="w:p")throw Error("Invalid Proposal table cell: missing closing paragraph.");
  }
  const ids=tag=>all(tag).map(n=>n.getAttribute("w:id"));
  const starts=ids("bookmarkStart"),ends=ids("bookmarkEnd");
  if(new Set(starts).size!==starts.length||new Set(ends).size!==ends.length||starts.length!==ends.length||starts.some(id=>!ends.includes(id)))throw Error("Invalid Proposal bookmark ranges.");
  const names=new Set(all("bookmarkStart").map(n=>n.getAttribute("w:name")));
  for(const link of all("hyperlink")){
    const anchor=link.getAttribute("w:anchor");
    if(anchor&&!names.has(anchor))throw Error("Invalid Proposal hyperlink target: "+anchor);
  }
}
