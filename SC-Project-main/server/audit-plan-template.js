import {isWorkday,auditSchedule} from "../shared/work-calendar.js";
import fs from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import JSZip from "jszip";
import {DOMParser,XMLSerializer} from "@xmldom/xmldom";
import {planningTask,planningWorksheet,workingDaysBetween} from "./planning-data.js";
import {kickoffScope} from "../shared/kickoff-scope.js";
import {detachProposalTemplate} from "./proposal-template.js";
import {assertProposalDocumentStructure} from "./manload-proposal.js";
import {resolveWorkspaceTemplate} from "./template-paths.js";
const source=resolveWorkspaceTemplate("5. SC202512-03-ECQSG_Empyrion_Digital_Internal_Audit_Plan_v2.0.docx","SC_AUDIT_PLAN_TEMPLATE_PATH");
const W="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const all=(n,t)=>Array.from(n.getElementsByTagName("w:"+t));
const children=n=>Array.from(n.childNodes).filter(x=>x.nodeType===1);
const text=n=>all(n,"t").map(x=>x.textContent).join("");
const remove=n=>n.parentNode.removeChild(n);
const unknown="[TO BE CONFIRMED]";
const clean=v=>String(v??"").trim();
const dateLabel=d=>new Date(d+"T00:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"});
const datesBetween=(a,b)=>{
 if(!(workingDaysBetween(a,b)>0))return [];
 const result=[];for(let t=Date.parse(a+"T00:00:00Z");t<=Date.parse(b+"T00:00:00Z");t+=86400000){const d=new Date(t);if(isWorkday(t))result.push(d.toISOString().slice(0,10));if(result.length>60)throw Error("Audit schedule exceeds 60 working days.");}return result;
};
export function auditPlanInputs(data){
 const plan=data.plan||{},brief=data.brief||{},team=data.team||[];
 const auditTasks=(data.phases||[]).filter(t=>/\b(?:internal[\s-]+audit(?:ing)?|ia)\b|ตรวจ(?:ประเมิน|สอบ)ภายใน/i.test(clean(t.phase_name)) && !/report|workshop|training|prepar|follow.up|corrective|รายงาน|อบรม/i.test(t.phase_name));
 const coded=auditTasks.filter(t=>clean(t.phase_code).toUpperCase()==="C2");
 const selected=coded.length===1?coded[0]:auditTasks.length===1?auditTasks[0]:null;
 const task=selected?planningTask(selected,team,planningWorksheet(plan.delivery_mode)):null;
 const explicit=brief.is_approved===1&&brief.audit_start&&brief.audit_end;
 const originalDates=explicit?datesBetween(brief.audit_start,brief.audit_end):task?datesBetween(task.start_date,task.end_date):[];
 const dates=data.auditDays!=null?auditSchedule(data.auditStart||originalDates[0],Number(data.auditDays)):originalDates;
 const mode=task?.onsite_days>0&&task?.offsite_days>0?"Hybrid":task?.onsite_days>0?"Onsite":task?.offsite_days>0?"Remote":unknown;
 const allocated=(task?.teamAllocations||[]).filter(m=>clean(m.name)&&clean(m.role));
 const assigned=allocated.length?allocated:task?.responsible_members?team.filter(m=>clean(m.display_name)&&clean(m.role_title)&&task.responsible_members.split(",").map(clean).includes(m.display_name)).map(m=>({name:m.display_name,role:m.role_title})): [];
 return {dates,mode,assigned,task,explicit:!!explicit,conflict:(data.auditDays!=null && dates.join()!==originalDates.join())||!!(explicit&&task?.start_date&&(brief.audit_start!==task.start_date||brief.audit_end!==task.end_date))};
}
// Dossier fields are recorded project inputs, not proof of an approved scope.
export function scopeDepartments(saved,...sources){
 const named=sources.map(s=>clean(s).match(/(?:^|\n)\s*(?:departments?(?: in scope)?|แผนก)\s*[:：]\s*([^\n]+)/i)?.[1]).find(Boolean);
 const usable=s=>s&&!/names not provided|^\d+\s*(?:departments?|แผนก)?$/i.test(clean(s));
 return [...new Set((usable(saved)?saved:usable(named)?named:"").split(/[,;\n]/).map(clean).filter(Boolean))];
}
export function auditPlanDetails(data){
 const plan=data.plan||{},brief=data.brief||{},project=data.project||{},client=data.client||{},engagement=data.engagement||{};
 const service=clean(plan.manload_service_name||project.service_name||plan.service_summary);
 const scopeText=value=>clean(value).replace(/\s+/g," ").toLowerCase();
 const sources=[brief.is_approved===1?brief.project_scope:"",plan.onsite_scope,plan.offsite_scope,project.scope_of_work];
 const scope=kickoffScope(...sources.filter(value=>scopeText(value)!==scopeText(service)));
 const departments=[...new Set((Array.isArray(engagement.departments)?engagement.departments:[]).map(clean).filter(Boolean))];
 if(!departments.length)departments.push(...scopeDepartments(plan.in_scope_departments,...sources));
 const count=clean(plan.in_scope_departments),headcount=engagement.headcount??plan.in_scope_headcount;
 const address=clean(client.registered_address);
 return {scope,service,departments,count,headcount,address};
}
const functionalDepartments=["Management, Compliance & Legal","Management, HR","Management, relevant process owners","Management, Compliance & Legal","Management, Compliance & Legal, Services Operation","HR","Management, Services Operation","IT, Services Operation"];
function auditDateRange(dates){
 if(!dates.length)return unknown;
 const runs=[];for(const d of dates){const last=runs.at(-1);if(last&&d.slice(0,7)===last.at(-1).slice(0,7)&&Date.parse(d)-Date.parse(last.at(-1))===86400000)last.push(d);else runs.push([d]);}
 if(dates.every(d=>d.slice(0,7)===dates[0].slice(0,7))){const labels=runs.map(r=>r.length===1?String(Number(r[0].slice(8))):Number(r[0].slice(8))+"–"+Number(r.at(-1).slice(8)));return labels.join(", ")+" "+new Date(dates[0]+"T00:00:00Z").toLocaleDateString("en-GB",{month:"long",year:"numeric",timeZone:"UTC"});}
 return dates.map(dateLabel).join("; ");
}
const timeLabel=m=>String(Math.floor(m/60)).padStart(2,"0")+":"+String(m%60).padStart(2,"0");
const smallNumbers = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const tens = ["", "", "twenty", "thirty", "forty", "fifty", "sixty"];
function approachDuration(days) {
 if (!days) return "over " + unknown;
 const words = days < 20 ? smallNumbers[days] : [tens[Math.floor(days / 10)], smallNumbers[days % 10]].filter(Boolean).join("-");
 return `over ${words} (${days}) ${days === 1 ? "day" : "days"}`;
}
// Weight complex sessions more heavily, then allocate a full morning/afternoon without repetitive filler rows.
function timedSessions(items,start,end){
 const total=end-start;if(!items.length)return [];
 const groupCount=Math.min(items.length,Math.floor(total/15));
 const groups=Array.from({length:groupCount},(_,i)=>items.slice(Math.floor(i*items.length/groupCount),Math.floor((i+1)*items.length/groupCount)));
 let cursor=start,remainingWeight=groups.reduce((sum,g)=>sum+g.reduce((n,x)=>n+x.weight,0),0);
 return groups.map((g,i)=>{const w=g.reduce((n,x)=>n+x.weight,0);const duration=i===groups.length-1?end-cursor:Math.max(15,Math.min(end-cursor-15*(groups.length-i-1),Math.round((end-cursor)*w/remainingWeight/15)*15));const time=timeLabel(cursor)+"–"+timeLabel(cursor+duration);cursor+=duration;remainingWeight-=w;return {time,topic:g.map(x=>x.topic).join("; "),auditee:[...new Set(g.map(x=>x.auditee))].join(" / "),evidence:g.map(x=>x.evidence).join("; ")};});
}
export async function exportAuditPlanTemplate(data){
 const bytes=await fs.readFile(source);
 if(createHash("sha256").update(bytes).digest("hex")!=="0eeb67b4a1477404510633a72a6e85b89b76b6a255a6e1b4593757259b8fc301")throw Error("Audit Plan source template changed; review the mapping.");
 const zip=await JSZip.loadAsync(bytes),parser=new DOMParser(),serializer=new XMLSerializer();
 const parse=async p=>parser.parseFromString(await zip.file(p).async("string"),"application/xml");
 const save=(p,d)=>zip.file(p,serializer.serializeToString(d));
 const doc=await parse("word/document.xml"),body=all(doc,"body")[0],b=children(body);
 const rows=n=>children(n).filter(x=>x.nodeName==="w:tr"),cells=n=>children(n).filter(x=>x.nodeName==="w:tc");
 function markRow(row, name){
   let props=children(row).find(node=>node.nodeName==="w:trPr");
   if(!props){
     props=doc.createElementNS(W,"w:trPr");
     row.insertBefore(props,cells(row)[0]);
   }
   let flag=children(props).find(node=>node.nodeName==="w:"+name);
   if(!flag){
     flag=doc.createElementNS(W,"w:"+name);
     const before=children(props).find(node=>name==="cantSplit"?["w:trHeight","w:tblHeader","w:tblCellSpacing","w:jc","w:hidden","w:ins","w:del","w:trPrChange"].includes(node.nodeName):["w:tblCellSpacing","w:jc","w:hidden","w:ins","w:del","w:trPrChange"].includes(node.nodeName));
     props.insertBefore(flag,before||null);
   }
   flag.setAttributeNS(W,"w:val","1");
 }
 function highlight(t){
   const run=t.parentNode;if(run?.nodeName!=="w:r")return;
   let props=children(run).find(x=>x.nodeName==="w:rPr");
   if(!props){props=doc.createElementNS(W,"w:rPr");run.insertBefore(props,run.firstChild);}
   let h=children(props).find(x=>x.nodeName==="w:highlight");
   if(!h){h=doc.createElementNS(W,"w:highlight");const after=children(props).find(x=>["w:u","w:effect","w:bdr","w:shd","w:fitText","w:vertAlign","w:rtl","w:cs","w:em","w:lang","w:eastAsianLayout","w:specVanish","w:oMath","w:rPrChange"].includes(x.nodeName));props.insertBefore(h,after||null);}
   h.setAttributeNS(W,"w:val","yellow");
 }
 function write(n,v){
   const value=String(v??"");const marked=all(n,"highlight").some(h=>h.getAttribute("w:val")==="yellow")||value.includes(unknown)||/\bTBC\b|to be confirmed/i.test(value);
   const ts=all(n,"t");if(!ts.length){if(!value)return;const p=all(n,"p")[0],r=doc.createElementNS(W,"w:r"),t=doc.createElementNS(W,"w:t");t.textContent=value;r.appendChild(t);p.appendChild(r);if(marked)highlight(t);return;}
   ts[0].textContent=value;ts[0].setAttribute("xml:space","preserve");if(marked)highlight(ts[0]);for(const t of ts.slice(1))t.textContent="";
 }
 function replace(n,from,to){for(const t of all(n,"t"))if(t.textContent.includes(from))t.textContent=t.textContent.split(from).join(to);}
 const plan=data.plan||{},brief=data.brief||{},project=data.project||{},client=data.client||{};
 const customer=plan.manload_customer_name||client.end_user||client.legal_name||project.client||unknown,code=plan.manload_project_code||project.project_code||project.id||unknown;
 const {dates,mode,assigned,task,explicit,conflict}=auditPlanInputs(data);
 const details=auditPlanDetails(data),dateText=auditDateRange(dates);
 const address=details.address||unknown;
 const duration=dates.length?dates.length+(dates.length===1?" Day":" Days")+(mode===unknown?" (audit mode TBC)":" "+mode+" audit"):unknown;
 const values=[customer,address,code,"ISO/IEC 27001:2022 Information Security Management System (ISMS)",dateText,duration,"Internal Audit","1.0 (Draft)"];
 rows(b[5]).forEach((r,i)=>write(cells(r)[1],values[i]));
 replace(b[7],"Empyrion Digital",customer);replace(b[10],"Empyrion Digital",customer);
 const approachMethod = {
   Onsite: ` of onsite visits at ${customer}’s premises from `,
   Remote: ` of remote audit sessions with ${customer} from `,
   Hybrid: ` of onsite visits and remote audit sessions with ${customer} from `,
 }[mode] || ` for ${customer} from `;
 // Edit the template's existing runs so duration, dates and hours keep their
 // original highlight boundaries, separate from the surrounding sentence.
 const approachRuns = children(b[18]).filter(node => node.nodeName === "w:r");
 write(approachRuns[1], approachDuration(dates.length));
 write(approachRuns[2], approachMethod);
 write(approachRuns[3], dateText + ".");
 for (const run of approachRuns.slice(4, 8)) write(run, "");
 if(mode==="Hybrid")write(b[23],"Observation: Onsite or remote walkthrough and direct observation of relevant security measures, systems and configurations, as appropriate.");
 if(mode==="Remote")write(b[23],"Observation: Remote walkthrough and direct observation of security measures, systems, and configurations where applicable.");
 // Reference functional roles are suggested, never represented as confirmed client departments.
 const {departments,count,headcount,scope,service}=details;
 const departmentSummary=departments.length?departments.join(", "):count;
 const aliases={"management":/management|executive|leadership|ผู้บริหาร/i,"compliance & legal":/compliance|legal|กฎหมาย|กำกับ/i,"hr":/human resource|\bhr\b|people|บุคคล/i,"it":/information technology|\bit\b|technology|เทคโนโลยี/i,"services operation":/operation|service|ปฏิบัติการ/i,"relevant process owners":/process|operation|owner|กระบวนการ/i};
 const resolveDepartment=role=>{const match=aliases[role.toLowerCase()];const known=match?departments.filter(name=>match.test(name)):[];return known.length?known.join(" / "):role;};
 const departmentMapping=role=>role.split(", ").map(resolveDepartment).join(", ");
 const readableScope=scope.replace(/\s+/g," ");
 const scopeSummary=readableScope.length<=260?readableScope:readableScope.slice(0,260).replace(/\s+\S*$/,"")+"… See General Notes for the full scope.";
 write(b[27],(scopeSummary?"Project scope: "+scopeSummary+" ":"Project scope: "+unknown+". ")+"The audit covers the ISO/IEC 27001:2022 themes below. Confirm department and auditee assignments."+(departmentSummary?" Recorded departments: "+departmentSummary+".":"")+(headcount!=null?" In-scope personnel: "+headcount+".":""));
 const clause8=rows(b[29])[2].cloneNode(true);["Clause 8","Operation – operational planning and control, risk assessment and risk treatment",functionalDepartments[2]].forEach((v,i)=>write(cells(clause8)[i],v));b[29].insertBefore(clause8,rows(b[29])[3]);
 for(const [i,r] of rows(b[29]).slice(1).entries())write(cells(r)[2],departmentMapping(functionalDepartments[i]));
 const teamTable=b[32],teamRow=rows(teamTable)[1].cloneNode(true);
 for(const r of rows(teamTable).slice(1))remove(r);
 const roster=assigned.length?assigned:[{name:unknown,role:"Auditor"}];
 const explicitLead=roster.find(m=>/^lead auditor\b/i.test(m.role||""));
 const lead=explicitLead|| (assigned.length===1?assigned[0]:null);
 for(const m of roster){const r=teamRow.cloneNode(true),isLead=m===lead;[isLead?"Lead Auditor (proposed)":"Auditor",m.name,isLead?"Lead and coordinate internal audit activities; review control domains; conduct interviews; collect and evaluate evidence; prepare findings and report.":"Conduct assigned audit sessions; collect and evaluate evidence; prepare findings and report."].forEach((v,i)=>write(cells(r)[i],v));teamTable.appendChild(r);}
 const scheduleNotes = [
   "The proposed assessment schedule is provided below. Times are indicative and may be adjusted based on evidence availability.",
   "Confirm time zone, availability, auditee roles, audit lead, independence and control applicability before issue.",
   mode === unknown ? "Confirm the audit method." : "",
   conflict ? "Audit dates conflict with the saved timeline. Reconcile before issue." : "",
 ].filter(Boolean);
 write(b[36], scheduleNotes.join(" "));
 // Keep page 1 intact without changing font or table widths.
 for(const i of [0,3,8,16,19]){
   const sp=all(b[i],"spacing")[0];if(sp)sp.setAttributeNS(W,"w:after",String(Math.max(0,Number(sp.getAttribute("w:after"))-100)));
 }
 const originalTables=[b[38],b[42],b[44]];
 const sessionRows=originalTables.flatMap(t=>rows(t).slice(2)).filter(r=>cells(r).length===4);
 const topics=sessionRows.filter(r=>!(/opening|wrap-up|closing meeting|^Empty$/i.test(text(cells(r)[1])))).flatMap(r=>{
   const cs=cells(r),topic=text(cs[1]).trim(),auditee=text(cs[2]).trim(),evidence=all(cs[3],"p").map(text).filter(Boolean).map(v=>v.trim().replace(/Roles and responsible/g,"Roles and responsibilities").replace(/MS365 & Cloud security/g,"Cloud security (where applicable)").replace(/\bNDS\b/g,"NDA").replace(/,\s*$/,""));
   if(/^IT operation$/i.test(topic)&&evidence.length>1)return [{topic:"IT Operations – Infrastructure & Access Control",auditee,evidence:evidence[0],weight:3},{topic:"IT Operations – Configuration, Cloud & Resilience",auditee,evidence:evidence.slice(1).join("; "),weight:3}];
   if(/^project management$/i.test(topic))return [{topic:"Project Management – Information Security in Projects",auditee,evidence:"Project scope and plans, information security requirements, project risk assessments, security acceptance criteria and project change approvals",weight:1},{topic:"Project Management – Evidence Review & Control Validation",auditee,evidence:"Project deliverables, review and approval records, evidence of security requirements and exception handling",weight:1}];
   return [{topic,auditee,evidence:evidence.join("; "),weight:/risk management|vulnerability/i.test(topic)?2:1}];
 });
 topics.push({topic:"Clause 8 – Operation",auditee:"ISMS Manager / process owners",evidence:"Operational planning records, risk assessment and treatment records",weight:2},{topic:"Physical Security",auditee:"Facilities / Services Operation",evidence:"Physical access records, equipment protection, environmental controls",weight:1},{topic:"ISMS Performance Evaluation",auditee:"Management / ISMS Manager",evidence:"ISMS objectives, monitoring and measurement results, management review records",weight:1},{topic:"Internal Audit & Continual Improvement",auditee:"ISMS Manager / relevant process owners",evidence:"Internal audit programme, prior findings, root cause analysis, corrective action records and effectiveness review",weight:1});
 const open={time:"09:00–09:30",topic:"Opening Meeting – Introduction of Audit Team, Scope, Objectives & Rules of Engagement",auditee:"All Department Representatives",evidence:"Audit scope confirmation, agenda walkthrough, logistics"};
 const close={time:"16:00–17:00",topic:"Closing Meeting – Presentation of preliminary findings, nonconformities, observations and agreed next steps",auditee:"All Department Representatives",evidence:"Preliminary audit findings summary, nonconformity list, proposed corrective action timeline"};
 const scheduleDates=dates.length?dates:[null],countDays=scheduleDates.length;
 const styleTable=originalTables[0].cloneNode(true),styleRows=rows(styleTable),rowStyles=[styleRows[2],styleRows[3]],lunchStyle=styleRows[6],pageBreak=b[40].cloneNode(true);
 for(const n of b.slice(38,47))remove(n);
 let topicIndex=0;
 for(let i=0;i<countDays;i++){
   const t=styleTable.cloneNode(true),rr=rows(t);
   write(cells(rr[0])[0],"Day "+(i+1)+" – "+(scheduleDates[i]?new Date(scheduleDates[i]+"T00:00:00Z").toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}):unknown)+"  (09:00 – 17:00)");
   for(const header of rr.slice(0,2)){markRow(header,"tblHeader");markRow(header,"cantSplit");}
   for(const r of rr.slice(2))remove(r);
   const remaining=topics.length-topicIndex,quota=Math.ceil(remaining/(countDays-i)),daily=topics.slice(topicIndex,topicIndex+quota);topicIndex+=quota;
   const split=Math.max(1,Math.floor(daily.length/2));
   const morning=daily.slice(0,split),afternoon=daily.slice(split);
   if(!morning.length)morning.push({topic:"Audit evidence review and outstanding controls",auditee:"Audit team / relevant process owners",evidence:"Evidence register and outstanding verification items",weight:1});
   if(!afternoon.length)afternoon.push({topic:"Evidence validation and audit documentation",auditee:"Audit team / relevant process owners",evidence:"Evidence cross-check, interview notes and preliminary findings",weight:1});
   const first=i===0?open:{time:"09:00–09:30",topic:"Day "+(i+1)+" Opening – Recap of previous day findings and agenda",auditee:"Audit team",evidence:"Previous day observation summary"};
   const last=i===countDays-1?close:{time:"16:30–17:00",topic:"Day "+(i+1)+" Wrap-up",auditee:"Audit team",evidence:"Preliminary observations and outstanding evidence"};
   const items=[first,...timedSessions(morning,570,720),null,...timedSessions(afternoon,780,i===countDays-1?960:990),last];
   let rowIndex=0;
   for(const item of items){const r=item?rowStyles[rowIndex++%2].cloneNode(true):lunchStyle.cloneNode(true);if(item)[item.time,item.topic,item.auditee,item.evidence].forEach((v,k)=>write(cells(r)[k],v));markRow(r,"cantSplit");t.appendChild(r);}
   if(i)body.insertBefore(pageBreak.cloneNode(true),b[47]);body.insertBefore(t,b[47]);
 }
 body.insertBefore(pageBreak.cloneNode(true),b[47]);
 if(mode==="Remote")write(b[48],"Please allocate appropriate personnel, remote meeting access, secure screen sharing and network access for each session in advance.");
 write(b[50],"The schedule is subject to minor adjustments based on evidence availability and audit conditions. Changes will be communicated by the designated audit lead.");
 if(readableScope.length>260||!scope){
   const scopePara=b[49].cloneNode(true);
   write(scopePara,scope?"Project scope reference: "+readableScope:"Project service: "+(service||unknown)+". Detailed project scope: "+unknown);
   body.insertBefore(scopePara,b[53]);
 }
 for(const p of all(doc,"p")){p.removeAttribute("w14:paraId");p.removeAttribute("w14:textId");}
 assertProposalDocumentStructure(doc);
 save("word/document.xml",doc);
 for(const p of Object.keys(zip.files).filter(n=>/^word\/header\d+\.xml$/.test(n))){const d=await parse(p);const ts=all(d,"t");const start=ts.findIndex(t=>t.textContent.includes("SC202512-03-"));
   if(start<0||!ts[start+1]?.textContent.includes("ECQSG"))throw Error("Audit Plan header mapping changed.");
   ts[start].textContent=ts[start].textContent.replace("SC202512-03-",code);ts[start+1].textContent=ts[start+1].textContent.replace("ECQSG","").replace(/\s*\|/,"  |");ts[start+1].setAttribute("xml:space","preserve");
   save(p,d);}
 await detachProposalTemplate(zip);
 if(zip.file("docProps/core.xml")){const d=await parse("docProps/core.xml");for(const n of children(d.documentElement))if(["title","subject","description","creator","lastModifiedBy","keywords"].includes(n.localName))n.textContent=n.localName==="title"?"Internal Audit Plan - "+code:"SC Control Center";save("docProps/core.xml",d);}
 for(const p of Object.keys(zip.files).filter(n=>/^word\/(document|header\d+)\.xml$/.test(n))){
   const d=await parse(p);if(/Empyrion Digital|SC202512-03-ECQSG/i.test(text(d)))throw Error("Sample customer data remains in Audit Plan.");
 }
 return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
}
