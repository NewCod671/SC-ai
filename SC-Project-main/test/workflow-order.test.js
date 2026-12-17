import test from "node:test";
import assert from "node:assert/strict";
import {workflowOrder,workflowPagesWithDocumentSteps,nextDocumentWorkflowPage} from "../shared/workflow-order.js";
import {projectDocumentCategories} from "../server/documents.js";
test("document workflow follows reference numbering 1–10",()=>{
 assert.deepEqual(workflowOrder,["Manload","Team Profile", "Proposal","Kick-off","Audit Plan","Audit Checklist","Close Meeting","Audit Report","CAR","Policy"]);
 assert.deepEqual(["audit_plan","checklist","close","audit_report","car","policy"].map(nextDocumentWorkflowPage),["Audit Checklist","Close Meeting","Audit Report","CAR","Policy",null]);
});
test("split document categories retain their existing permission boundaries",()=>{
 assert.deepEqual(workflowPagesWithDocumentSteps(["Audit Checklist"]),["Audit Checklist","Audit Plan"]);
 assert.deepEqual(workflowPagesWithDocumentSteps(["Audit Report"]),["Audit Report","CAR"]);
 assert.deepEqual(workflowPagesWithDocumentSteps(["Manload"]),["Manload"]);
 for(const [key,types,page] of [["audit_plan",["audit_plan"],"Audit Checklist"],["checklist",["audit_checklist","audit_note"],"Audit Checklist"],["audit_report",["audit_report"],"Audit Report"],["car",["car_form"],"Audit Report"]]) assert.deepEqual(projectDocumentCategories[key],{types,page});
});
