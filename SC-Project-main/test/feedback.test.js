import test from "node:test";
import assert from "node:assert/strict";
import {auditPlanDetails,auditPlanInputs} from "../server/audit-plan-template.js";
import {proposeTimeline} from "../shared/timeline-plan.js";
import {workingDaysBetween} from "../server/planning-data.js";
import {engagementType} from "../shared/engagement.js";
import {missingProposalFields,scheduleMatches} from "../shared/proposal.js";
import {isCurrentRun,timelineSource} from "../server/audit-source.js";
import {buildIAClose,buildChecklistAuditReport} from "../server/audit-report.js";
const task={phase_name:"ISO 27001 – Internal Audit (on-site)",phase_code:"IA1",start_date:"2027-05-03",end_date:"2027-05-05"};
const phases=[task,{...task,phase_name:"Internal Audit Report",end_date:"2027-05-06"},{...task,phase_name:"Closing Meeting",end_date:"2027-05-07"}];
test("Audit differentiates fieldwork, reporting and closing dates",()=>{
  assert.deepEqual(auditPlanInputs({phases}).dates,["2027-05-03","2027-05-05"]);
  const source=timelineSource({phases});
  const a={controls:[{id:"4.1",requirement:"Scope"}],current_version:1};
  const runs=[{revision:1,id:"QA",stale:false,results:[]}];
  for(const build of [buildChecklistAuditReport,buildIAClose]){
    const doc=build({name:"Test"},a,runs,[{type:"timeline",text:source}]);
    assert.match(doc.content,/2027-05-03 – 2027-05-05/);
    if(build===buildIAClose)assert.match(doc.content,/2027-05-07/);
  }
});
test("Stale, mismatched or failed assessments cannot be current",()=>{
  const run={revision:2,stale:false,status:"completed",results:[]};
  assert.ok(isCurrentRun(run,2));
  for(const change of [{revision:1},{stale:true},{status:"failed"},{results:null}])assert.ok(!isCurrentRun({...run,...change},2));
});
test("Department list resolves even when intake saved only a count",()=>{
  const d=auditPlanDetails({project:{scope_of_work:"Departments: HR, IT, HR"},plan:{in_scope_departments:"2 departments (names not provided)"}});
  assert.deepEqual(d.departments,["HR","IT"]);
});
test("Timeline skips Songkran and Coronation Day",()=>{
  for(const [start,end] of [["2027-04-13","2027-04-16"],["2027-05-04","2027-05-05"]]){
    assert.equal(proposeTimeline(start,[{id:1,duration_days:1}],[{id:1,section_id:1,mandays:1}]).startDate,end);
    assert.equal(workingDaysBetween(start,end),1);
  }
});
test("Non-implementation work has its own reference",()=>{
  assert.equal(engagementType("","Surveillance audit"),"surveillance");
  assert.equal(engagementType("","Re-certification"),"recertification");
});
test("Issue checks incomplete fields and changes to saved dates",()=>{
  assert.equal(missingProposalFields({fields:["", "To confirm","[TO BE CONFIRMED]","TBD","ok"].map(value=>({value}))}).length,4);
  const draft={fields:[{id:"task-0-0",label:"IA1",activity:task.phase_name,startDate:task.start_date,endDate:task.end_date}]};
  assert.ok(scheduleMatches(draft,[task]));
  assert.ok(!scheduleMatches(draft,[{...task,end_date:"2027-05-10"}]));
});
test("Proposal rows must match saved activities one to one even with repeated codes",()=>{
  const a={id:"task-0-0",label:task.phase_code,activity:task.phase_name,startDate:task.start_date,endDate:task.end_date};
  const other={...task,phase_name:"Other fieldwork"};
  assert.equal(scheduleMatches({fields:[a,{...a,id:"task-1-0"}]},[task,other]),false);
  assert.equal(scheduleMatches({fields:[a,{...a,id:"task-1-0",activity:other.phase_name}]},[other,task]),true);
});
