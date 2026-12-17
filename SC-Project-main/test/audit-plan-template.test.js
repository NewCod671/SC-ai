import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {DOMParser} from "@xmldom/xmldom";
import {auditPlanDetails,auditPlanInputs,exportAuditPlanTemplate} from "../server/audit-plan-template.js";
const data={project:{id:"TEST-AUDIT",client:"Fixture Client",scope_of_work:"Cloud scope"},plan:{delivery_mode:"Onsite",in_scope_departments:"8 departments",in_scope_headcount:40},client:{registered_address:"Verified address"},brief:{},team:[{id:1,display_name:"Assigned Person",role_title:"Consultant"},{id:2,display_name:"Not Assigned",role_title:"Internal Auditor"}],phases:[{phase_name:"Internal Audit Workshop",start_date:"2027-03-15",end_date:"2027-03-15"},{phase_name:"Internal Audit",phase_code:"C2",start_date:"2027-03-25",end_date:"2027-03-30",member_allocations:JSON.stringify({onsiteSheet:{1:{offsiteDays:4}}})}]};
test("Internal Audit uses C2 dates and selected worksheet allocation only",()=>{
 const a=auditPlanInputs(data);assert.deepEqual(a.dates,["2027-03-25","2027-03-26","2027-03-29","2027-03-30"]);assert.equal(a.mode,"Remote");assert.deepEqual(a.assigned.map(m=>m.name),["Assigned Person"]);
});
test("the audit scope skips a service label and a copied Manload notification",()=>{
 const service="ISO consulting";
 assert.equal(auditPlanDetails({project:{service_name:service},plan:{onsite_scope:service,offsite_scope:"Complete Manload generated and saved"}}).scope,"");
 assert.equal(auditPlanDetails({project:{service_name:service,scope_of_work:"Review the ISMS"},plan:{onsite_scope:service}}).scope,"Review the ISMS");
});
test("Audit plan source template replaces client and header, and schedules one table per workday",async()=>{
 const z=await JSZip.loadAsync(await exportAuditPlanTemplate(data),{checkCRC32:true});
 const read=async p=>new DOMParser().parseFromString(await z.file(p).async("string"),"application/xml");
 const d=await read("word/document.xml"),h=await read("word/header1.xml");
 const text=n=>Array.from(n.getElementsByTagName("w:t")).map(x=>x.textContent).join("");
 assert.match(text(h),/TEST-AUDIT/);assert.doesNotMatch(text(h),/SC202512-03-ECQSG/);
 const body=text(d);assert.match(body,/Fixture Client/);assert.match(body,/4 Days Remote audit/);assert.match(body,/Day 4.*30 March 2027/);assert.match(body,/Assigned Person/);assert.doesNotMatch(body,/Empyrion Digital|Not Assigned|Prame Srirungthum|27 July 2026/i);assert.equal(d.getElementsByTagName("w:tbl").length,7);
});

test("reference highlights remain on editable fields and unknowns; draft scope is not trusted",async()=>{
 const z=await JSZip.loadAsync(await exportAuditPlanTemplate({...data,client:{},brief:{is_approved:0,project_scope:"UNAPPROVED SCOPE"}}));
 const d=new DOMParser().parseFromString(await z.file("word/document.xml").async("string"),"application/xml");
 const runs=Array.from(d.getElementsByTagName("w:r"));
 const highlighted=runs.filter(r=>Array.from(r.getElementsByTagName("w:highlight")).some(h=>h.getAttribute("w:val")==="yellow")).map(r=>Array.from(r.getElementsByTagName("w:t")).map(t=>t.textContent).join(""));
 assert.ok(highlighted.some(t=>t.includes("Fixture Client")));assert.ok(highlighted.some(t=>t.includes("[TO BE CONFIRMED]")));
 const body=Array.from(d.getElementsByTagName("w:t")).map(t=>t.textContent).join("");assert.match(body,/Cloud scope/);assert.doesNotMatch(body,/UNAPPROVED SCOPE/);
});

test("Operational Approach keeps the reference sentence and highlights only its variable fields", async () => {
 const zip = await JSZip.loadAsync(await exportAuditPlanTemplate(data));
 const doc = new DOMParser().parseFromString(await zip.file("word/document.xml").async("string"), "application/xml");
 const readText = node => Array.from(node.getElementsByTagName("w:t")).map(item => item.textContent).join("");
 const approach = Array.from(doc.getElementsByTagName("w:p")).find(p => readText(p).startsWith("The Internal Audit will be conducted "));
 assert.ok(approach);
 assert.equal(readText(approach), "The Internal Audit will be conducted over four (4) days of remote audit sessions with Fixture Client from 25–26, 29–30 March 2027. All sessions will be held between 09:00 and 17:00 with a one-hour lunch break each day.");
 const highlighted = Array.from(approach.getElementsByTagName("w:r"))
   .filter(r => Array.from(r.getElementsByTagName("w:highlight")).some(h => h.getAttribute("w:val") === "yellow"))
   .map(readText).filter(Boolean);
 assert.deepEqual(highlighted, ["over four (4) days", "25–26, 29–30 March 2027.", "09:00 and 17:00"]);
 assert.match(readText(doc), /Confirm time zone, availability/);
});

test("draft proposes role-specific auditees and full non-overlapping daily schedules without repeated generic fillers",async()=>{
 const z=await JSZip.loadAsync(await exportAuditPlanTemplate(data));const d=new DOMParser().parseFromString(await z.file("word/document.xml").async("string"),"application/xml");const text=n=>Array.from(n.getElementsByTagName("w:t")).map(t=>t.textContent).join("");
 const tables=Array.from(d.getElementsByTagName("w:tbl")).slice(3);assert.equal(tables.length,4);
 for(const t of tables){const rows=Array.from(t.getElementsByTagName("w:tr")).slice(2);let last=540;for(const r of rows){const cells=Array.from(r.getElementsByTagName("w:tc"));if(cells.length===1){assert.equal(last,720);last=780;continue;}const match=text(cells[0]).match(/^(\d\d):(\d\d)–(\d\d):(\d\d)$/);assert.ok(match,text(cells[0]));const [,h,m,h2,m2]=match;assert.equal(+h*60+(+m),last);last=+h2*60+(+m2);assert.ok(text(cells[2]));}assert.equal(last,1020);}
 assert.match(text(d),/Lead Auditor \(proposed\)/);assert.match(text(d),/ISMS Manager/);assert.doesNotMatch(text(d),/Relevant auditee \(TBC\)|Evidence review \/ follow-up \(proposed\)/);assert.match(text(d),/Configuration, Cloud & Resilience/);
 for(const t of tables){
   const rows=Array.from(t.getElementsByTagName("w:tr"));
   assert.ok(rows.slice(0,2).every(row=>row.getElementsByTagName("w:tblHeader").length));
   assert.ok(rows.every(row=>row.getElementsByTagName("w:cantSplit").length));
 }
});

test("Custom working days change the Word agenda across Thai holidays without editing saved dates",async()=>{
  const input={...data,auditStart:"2027-04-12",auditDays:3};
  assert.deepEqual(auditPlanInputs(input).dates,["2027-04-12","2027-04-16","2027-04-19"]);
  const zip=await JSZip.loadAsync(await exportAuditPlanTemplate(input));
  const doc=new DOMParser().parseFromString(await zip.file("word/document.xml").async("string"),"application/xml");
  const lines=Array.from(doc.getElementsByTagName("w:t")).map(n=>n.textContent);
  assert.equal(lines.filter(t=>/^Day \d+ – /.test(t)).length,3);
  assert.ok(lines.some(t=>t.includes("three (3) days")));
  assert.throws(()=>auditPlanInputs({...input,auditDays:61}));
  assert.equal(auditPlanInputs(data).dates.length,4);
});
