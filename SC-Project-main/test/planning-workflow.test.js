import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { exportPlanningProjectDocument } from "../server/documents.js";
import { planningTask, planningWorksheet, workingDaysBetween } from "../server/planning-data.js";

const phase = {
  phase_code:"A1", phase_name:"Review", start_date:"2026-11-27", end_date:"2026-11-30",
  duration_days:30, mandays:7, onsite_days:2, offsite_days:5,
  member_allocations:JSON.stringify({
    onsiteSheet:{1:{onsiteDays:2,offsiteDays:1}},
    offsiteSheet:{2:{offsiteDays:4}}
  })
};
const team=[{id:1,display_name:"Onsite Member"},{id:2,display_name:"Offsite Member"}];

test("planning handoff uses one sheet and keeps working days distinct from Manload duration", () => {
  const onsite=planningTask(phase,team,planningWorksheet("Hybrid"));
  const offsite=planningTask(phase,team,planningWorksheet("Offsite"));
  assert.equal(onsite.mandays,7);
  assert.equal(offsite.mandays,7);
  assert.equal(offsite.responsible_members,"Onsite Member, Offsite Member");
  assert.equal(offsite.duration_days,30);
  assert.equal(offsite.workingDays,2);
  assert.equal(workingDaysBetween("2026-02-30","2026-03-05"),null);
  assert.equal(workingDaysBetween("2026-11-28","2026-11-29"),0);
});

test("Timeline XLSX uses reference layout and saved task dates and weekdays", async () => {
  const {buffer}=await exportPlanningProjectDocument("timeline",{
    project:{id:"FIXTURE",name:"Sample",client:"Sample client"},plan:{delivery_mode:"Offsite"},brief:{},phases:[phase],team
  });
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet=workbook.getWorksheet("ISO27001 V4");
  assert.equal(sheet.getCell("E9").value.toISOString().slice(0,10),"2026-11-27");
  assert.equal(sheet.getCell("F9").value.result.toISOString().slice(0,10),"2026-11-30");
  assert.equal(sheet.getCell("G9").value,2);
  assert.match(sheet.getCell("F9").value.formula,/WORKDAY/);
  assert.equal(sheet.getCell("E3").value,"Sample client | FIXTURE");
  assert.equal(workbook.worksheets.length,1);
});

test("reference timeline keeps planned dates in visible month columns and correct border styles", async () => {
  const JSZip=(await import("jszip")).default;
  const {DOMParser}=await import("@xmldom/xmldom");
  const {buffer}=await exportPlanningProjectDocument("timeline",{
    project:{id:"FIXTURE",name:"Sample",client:"Sample client"},plan:{},
    brief:{},sections:[{id:1,section_name:"Phase 1",duration_days:30}],
    phases:[{...phase,section_id:1,start_date:"2026-11-30",end_date:"2026-11-30"}],team
  });
  const zip=await JSZip.loadAsync(buffer,{checkCRC32:true});
  const parse=async p=>new DOMParser().parseFromString(await zip.file(p).async("string"),"application/xml");
  const sheet=await parse("xl/worksheets/sheet4.xml"),styles=await parse("xl/styles.xml");
  const cols=Array.from(sheet.getElementsByTagName("col"));
  const visible=cols.find(c=>c.getAttribute("min")==="8");
  assert.notEqual(visible.getAttribute("hidden"),"1");
  const last=Number(visible.getAttribute("max"));
  const col=n=>{let s="";while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;};
  const cells=new Map(Array.from(sheet.getElementsByTagName("c")).map(c=>[c.getAttribute("r"),c]));
  const val=a=>Number(cells.get(a).getElementsByTagName("v")[0]?.textContent);
  const taskStart=val("E9"),taskEnd=val("F9");
  let highlighted=0;
  for(let c=8;c<=last;c++){const date=val(col(c)+"6");if(date>=taskStart&&date<=taskEnd)highlighted++;}
  assert.equal(highlighted,1);
  assert.equal(cells.get("H8").getAttribute("s"),"61");
  assert.equal(cells.get(col(last)+"9").getAttribute("s"),"105");
  const monthEnd=Array.from(cells.values()).find(c=>c.getAttribute("s")==="35");
  assert.ok(monthEnd);
  const rules=Array.from(sheet.getElementsByTagName("cfRule"));
  assert.deepEqual(rules.map(r=>r.getAttribute("dxfId")),["32","31"]);
  assert.match(rules[1].getElementsByTagName("formula")[0].textContent,/On Plan/);
  const green=styles.getElementsByTagName("dxfs")[0].getElementsByTagName("dxf")[31];
  assert.equal(green.getElementsByTagName("border").length,0);
  assert.equal(green.getElementsByTagName("bgColor")[0].getAttribute("rgb"),"FF91CB77");
});

test("downstream preflight detects unnamed, missing and roleless allocations in the consolidated worksheet",async()=>{
 const {unassignedAllocationTasks}=await import("../server/planning-data.js");
 const phases=[{phase_code:"C2",member_allocations:JSON.stringify({onsiteSheet:{1:{offsiteDays:2},2:{onsiteDays:1}},offsiteSheet:{3:{offsiteDays:4}}})}];
 const roster=[{id:1,display_name:"Assigned",role_title:"Consultant"},{id:2,display_name:"",role_title:"Consultant"},{id:3,display_name:"Another",role_title:"Auditor"}];
 assert.deepEqual(unassignedAllocationTasks(phases,roster,"onsiteSheet"),["C2"]);
 assert.deepEqual(unassignedAllocationTasks(phases,roster,"offsiteSheet"),["C2"]);
 assert.deepEqual(unassignedAllocationTasks(phases,roster.map(m=>m.id===2?{...m,display_name:"Assigned Two"}:m),"onsiteSheet"),[]);
 assert.deepEqual(unassignedAllocationTasks(phases,roster.filter(m=>m.id!==3),"offsiteSheet"),["C2"]);
});
