import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {DOMParser} from "@xmldom/xmldom";
import {exportKickoffTemplate} from "../server/kickoff-template.js";
import {suggestKickoffDeliveryActivities} from "../server/kickoff-delivery.js";
test("Kick-off preserves 16 source slides and replaces customer scope, schedule, team, notes and sample commitments",async()=>{
 const buffer=await exportKickoffTemplate({project:{id:"TEST-KICK",client:"Example Customer",name:"ISO service"},plan:{manload_customer_name:"New client",manload_service_name:"ISO/IEC 27001:2022 Implement and Certification",onsite_scope:"8 departments and 40 people",delivery_mode:"Onsite"},brief:{},sections:[{id:1,section_name:"Phase 1",duration_days:5}],phases:[{id:1,section_id:1,phase_code:"A1",phase_name:"Kick off meeting",start_date:"2026-12-01",end_date:"2026-12-01",mandays:1,onsite_days:1,offsite_days:0,member_allocations:"{}"}],team:[{id:1,display_name:"New staff",role_title:"Project Manager",work_phone:"+1 202 555 0101",work_email:"kickoff@example.com"},{id:2,display_name:"Fixture Assistant",role_title:"Assistant"}]});
 const z=await JSZip.loadAsync(buffer,{checkCRC32:true});
 assert.equal(Object.keys(z.files).filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).length,16);
 const xml=async n=>z.file(n).async("string");
 const combined=(await Promise.all(Object.keys(z.files).filter(n=>/^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(n)).map(xml))).join(" ");
 assert.doesNotMatch(combined,/Empyrion|SimplePay|Cyrus Lok|Within 90|mid-October/);
 assert.match(combined,/8 departments and 40 people/);assert.match(combined,/New staff/);
 assert.match(combined,/TEST-KICK/);assert.ok(z.file("ppt/media/kickoff-timeline.png"));assert.ok(z.file("ppt/media/kickoff-organization.png"));
 assert.equal(z.file("ppt/media/image11.emf"),null);assert.equal(z.file("ppt/media/image14.png"),null);
 assert.match(await xml("ppt/slides/slide4.xml"),/>1 Day</);
 const deliverables=await xml("ppt/slides/slide11.xml");
 assert.match(deliverables,/Conditions of Delivery/);
 assert.match(deliverables,/Within 1 Day/);
 assert.match(deliverables,/<a:highlight><a:srgbClr val="FFFF00"\/>/);
 const contactSlide=await xml("ppt/slides/slide14.xml");
 assert.ok(contactSlide.includes("+1 202 555 0101"));
 assert.ok(contactSlide.includes("kickoff@example.com"));
 assert.match(contactSlide,/TO BE CONFIRMED/);
 assert.doesNotMatch(await xml("ppt/slides/slide14.xml"),/\(verify\)/);
});

test("Scope slide keeps aligned editable labels and complete scope without sample values",async()=>{
 const scope="Implement ISO/IEC 27001:2022 for 8 departments and 40 people. The project requires stakeholder coordination, gap assessment, risk assessment workshops, ISMS policy drafting and independent internal audit. Primary storage is cloud SaaS. Communications and documents are in English.";
 const buffer=await exportKickoffTemplate({project:{id:"TEST-LAYOUT",client:"New client",name:"ISO",scope_of_work:scope},plan:{onsite_scope:"Complete Manload generated and saved · 15 activities",delivery_mode:"Onsite",in_scope_headcount:40,in_scope_departments:"8 departments",primary_storage:"cloud SaaS",document_language:"English"},sections:[{id:1,section_name:"Phase 1",duration_days:30}],phases:[{id:1,section_id:1,phase_code:"A1",phase_name:"Kick off meeting",start_date:"2026-12-01",end_date:"2026-12-01",mandays:1,onsite_days:1,offsite_days:0,member_allocations:"{}"}],team:[{id:1,display_name:"New staff",role_title:"Project Manager"}]});
 const z=await JSZip.loadAsync(buffer,{checkCRC32:true}),d=new DOMParser().parseFromString(await z.file("ppt/slides/slide4.xml").async("string"),"application/xml");
 const shapes=Array.from(d.getElementsByTagName("p:sp")).filter(s=>s.getElementsByTagName("p:cNvPr")[0]?.getAttribute("name").startsWith("Scope "));
 const labels=shapes.filter(s=>s.getElementsByTagName("p:cNvPr")[0].getAttribute("name").endsWith(" label"));
 const values=shapes.filter(s=>!labels.includes(s));
 assert.equal(labels.length,5);
 const x=s=>s.getElementsByTagName("a:off")[0].getAttribute("x");
 assert.equal(new Set(labels.map(x)).size,1);assert.equal(new Set(values.map(x)).size,1);assert.notEqual(x(labels[0]),x(values[0]));
 const intervals=values.map(s=>{const y=Number(s.getElementsByTagName("a:off")[0].getAttribute("y")),h=Number(s.getElementsByTagName("a:ext")[0].getAttribute("cy"));return [y,y+h];}).sort((a,b)=>a[0]-b[0]);
 for(let i=1;i<intervals.length;i++)assert.ok(intervals[i][0]>=intervals[i-1][1]-1);
 const t=values.flatMap(s=>Array.from(s.getElementsByTagName("a:t")).map(n=>n.textContent)).join(" ");
 assert.ok(t.includes(scope.replace(/\. /g,". - "))||scope.split(/(?<=[.!?])\s+/).every(v=>t.includes(v)));
 assert.match(t,/Certification type: \[TO BE CONFIRMED\]/);assert.match(t,/3rd parties: \[TO BE CONFIRMED\]/);
 assert.doesNotMatch(t,/13 departments|16 people|SimplePay|Complete Manload generated and saved/);
});

test("missing Scope stays highlighted and selected delivery activity supplies the proposed deadline",async()=>{
 const buffer=await exportKickoffTemplate({
   project:{id:"TEST-DRAFT",client:"Example Customer",name:"ISO"},
   plan:{onsite_scope:"Complete Manload generated and saved"},
   sections:[{id:1,section_name:"Phase 1",duration_days:5}],
   phases:[
     {id:1,section_id:1,phase_code:"A1",phase_name:"Kick off meeting",start_date:"2026-12-01",end_date:"2026-12-01"},
     {id:2,section_id:1,phase_code:"A2",phase_name:"Gap Assessment",start_date:"2026-12-02",end_date:"2026-12-05"},
     {id:3,section_id:1,phase_code:"A3",phase_name:"Follow-up",start_date:"2026-12-07",end_date:"2026-12-07"}
   ],
   team:[{id:1,display_name:"Fixture Staff",role_title:"Project Manager"}],
   deliveryActivities:new Map([[1,2]])
 });
 const z=await JSZip.loadAsync(buffer);
 const scope=await z.file("ppt/slides/slide4.xml").async("string");
 const outputs=await z.file("ppt/slides/slide11.xml").async("string");
 assert.match(scope,/Project scope: \[TO BE CONFIRMED\]/);
 assert.match(scope,/<a:highlight><a:srgbClr val="FFFF00"\/>/);
 assert.doesNotMatch(scope,/Complete Manload generated and saved/);
 assert.match(outputs,/Gap Analysis Report/);
 assert.match(outputs,/Within 5 Days/);
});

test("delivery suggestions reject activity IDs that are outside the selected phase",async()=>{
 const phases=[
   {id:11,section_id:1,phase_name:"Gap report",start_date:"2026-12-01",end_date:"2026-12-02"},
   {id:22,section_id:2,phase_name:"Audit report",start_date:"2026-12-03",end_date:"2026-12-04"}
 ];
 const model=async()=>({text:JSON.stringify({conditions:[
   {phaseId:1,activityId:22},{phaseId:2,activityId:22},{phaseId:3,activityId:11}
 ]})});
 assert.deepEqual(await suggestKickoffDeliveryActivities([{id:1},{id:2}],phases,model),new Map([[2,22]]));
});
