import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import mammoth from "mammoth";
import JSZip from "jszip";
import { proposalReadinessBlocker } from "../shared/proposal.js";
import {
  TECHNICAL_PROPOSAL_TEMPLATE,
  readTechnicalProposalTemplate,
  exportTechnicalProposalDocx,
  parseProposalDraft,
  validateProposalDraft,
  chunkProposalFields,
  parseProposalFieldUpdates
} from "../server/proposal-template.js";

test("Proposal draft parser accepts the versioned editable field structure", () => {
  const value = { schema: "ecq-technical-proposal/v1", fields: [{ id: "p1-g0", originalValue: "Old", value: "New" }] };
  assert.deepEqual(parseProposalDraft(JSON.stringify(value)), value);
  assert.equal(validateProposalDraft(JSON.stringify(value)).fields.length, 1);
  assert.equal(parseProposalDraft("not-json"), null);
});

test("Proposal cannot be generated until Manload and every Timeline date are saved", () => {
  assert.match(proposalReadinessBlocker({hasManloadAccess:false}),/Manload access/);
  assert.match(proposalReadinessBlocker({hasManloadAccess:true,hasPlan:false,activityCount:0}),/Save Manload/);
  assert.match(proposalReadinessBlocker({hasManloadAccess:true,hasPlan:true,activityCount:1,timelineDirty:true,timelineIncomplete:true}),/Save Timeline changes/);
  assert.match(proposalReadinessBlocker({hasManloadAccess:true,hasPlan:true,activityCount:1,timelineDirty:false,timelineIncomplete:true}),/every activity/);
  assert.equal(proposalReadinessBlocker({hasManloadAccess:true,hasPlan:true,activityCount:1,timelineDirty:false,timelineIncomplete:false}),"");
});

test("Proposal preparer prefers the profile name and never uses a saved email as a name", async () => {
  const {proposalPreparer}=await import("../server/manload-proposal.js");
  assert.equal(proposalPreparer({prepared_by:"pattanan.cha@e-cq.net"},{displayName:"Pattanan Chandanu"}),"Pattanan Chandanu");
  assert.equal(proposalPreparer({prepared_by:"pattanan.cha@e-cq.net"},{}),"[TO BE CONFIRMED]");
  assert.equal(proposalPreparer({prepared_by:"Pattanan Chandanu"},{}),"Pattanan Chandanu");
});

test("Proposal fills deliverables from Manload and keeps confirmation only for absent source facts", async () => {
  const {manloadProposal}=await import("../server/manload-proposal.js");
  const draft=manloadProposal({id:"FIX-1",name:"Security Project",client:"Fixture Client",service_name:"ISO 27001"},{
    prepared_by:"Project Author",proposal_reviewer_name:"Reviewer Name",proposal_approver_name:"Approver Name",
    proposal_contact_name:"Client Contact",proposal_contact_role:"Project Lead",proposal_contact_phone:"000-111-2222",proposal_contact_email:"client@example.invalid"
  },[{id:1,section_name:"Phase 1",duration_days:5}],[{section_id:1,phase_code:"A1",phase_name:"Kick-off meeting",mandays:1}],
  [{display_name:"Consultant One",role_title:"Consultant Level 2"}],{worksheet:"onsiteSheet",durationDays:5,mandays:1,onsiteDays:1,offsiteDays:0});
  const value=id=>draft.fields.find(field=>field.id===id)?.value;
  assert.equal(value("outputs"),"A1 — Kick-off presentation and project plan");
  for(const id of ["author","reviewer","approver","contact-name","contact-phone","contact-email"])assert.notEqual(value(id),"[TO BE CONFIRMED]",id);
  assert.equal(value("terms"),"[TO BE CONFIRMED]");
});

test("Proposal draft validation rejects duplicate or oversized field entries", () => {
  assert.equal(validateProposalDraft(JSON.stringify({ schema: "ecq-technical-proposal/v1", fields: [{ id: "x", value: "a" }, { id: "x", value: "b" }] })), null);
  assert.equal(validateProposalDraft(JSON.stringify({ schema: "ecq-technical-proposal/v1", fields: [{ id: "x", value: "a".repeat(12001) }] })), null);
});

test("ECQ Proposal template exposes yellow fields and exports edits without rebuilding the document", { skip: !fs.existsSync(TECHNICAL_PROPOSAL_TEMPLATE) }, async () => {
  const template = await readTechnicalProposalTemplate();
  assert.ok(template.fields.length > 260);
  assert.ok(template.fields.some(field => field.section === "Document Status"));
  assert.ok(template.fields.some(field => field.originalValue.includes("18th March 2026")));
  const fields = template.fields.map(field => ({ ...field, value: field.id === "p95-g0" ? "PROPOSAL ROUND TRIP TEST" : field.originalValue }));
  const buffer = await exportTechnicalProposalDocx(fields);
  const extracted = await mammoth.extractRawText({ buffer });
  assert.match(extracted.value, /PROPOSAL ROUND TRIP TEST/);
  assert.match(extracted.value, /E-CQURITY/);
  assert.ok(buffer.length > 1_000_000);
  const fullyFilled = await exportTechnicalProposalDocx(template.fields.map(field => ({ ...field, value: "REVIEWED VALUE" })));
  const zip = await JSZip.loadAsync(fullyFilled);
  const xml = await zip.file("word/document.xml").async("string");
  assert.match(xml, /w:val="yellow"/);
});

test("Proposal AI response parser extracts fenced or surrounded JSON and accepts only current batch IDs", () => {
  const parsed = parseProposalFieldUpdates('Here is the result:\n\x60\x60\x60json\n{"updates":{"p1-g0":"Updated","other":"Ignore"}}\n\x60\x60\x60', ["p1-g0"]);
  assert.deepEqual(parsed, { "p1-g0": "Updated" });
  assert.equal(parseProposalFieldUpdates("I cannot produce JSON.", ["p1-g0"]), null);
});

test("Proposal field batching keeps every field and respects the configured batch size", () => {
  const fields = Array.from({ length: 37 }, (_, index) => ({ id: String(index) }));
  const chunks = chunkProposalFields(fields, 16);
  assert.deepEqual(chunks.map(chunk => chunk.length), [16, 16, 5]);
  assert.deepEqual(chunks.flat(), fields);
});

test("Organization Chart export fills the supplied PowerPoint template without rebuilding its package", { skip: !fs.existsSync(new URL("../../Example/2.Proposal/2.2 SC202512-03-ECQSG-OrganizationChart-V1.0.pptx", import.meta.url)) }, async () => {
  const { openExampleTemplate } = await import("../server/example-templates.js");
  const { exportOrganizationChartTemplate } = await import("../server/organization-chart-template.js");
  const { bytes } = await openExampleTemplate("org_chart");
  const members = [
    {display_name:"Fixture PM",role_title:"Project Manager Level 1"},
    {display_name:"Fixture Assistant",role_title:"Project Manager Assistant Level 1"},
    {display_name:"Fixture Senior",role_title:"Senior Consultant Level 3"},
    {display_name:"Fixture Consultant 1",role_title:"Consultant Level 3"},
    {display_name:"Fixture Consultant 2",role_title:"Consultant Level 2"},
    {display_name:"Fixture Auditor",role_title:"Internal Auditor Level 2"}
  ];
  const output = await exportOrganizationChartTemplate({team:members});
  const originalZip = await JSZip.loadAsync(bytes), outputZip = await JSZip.loadAsync(output);
  for (const name of Object.keys(originalZip.files).filter(name=>!originalZip.files[name].dir&&name!=="ppt/slides/slide1.xml")) {
    assert.deepEqual(await outputZip.file(name).async("nodebuffer"),await originalZip.file(name).async("nodebuffer"),name);
  }
  const slide = await outputZip.file("ppt/slides/slide1.xml").async("string");
  for (const member of members) assert.ok(slide.includes(member.display_name),member.display_name);
  for (const oldName of ["Jirattikan Bussadee","Jay-Bernue Tan","Nutchaya Aiempai","Kanvara Pravitpinyo","Raiwin Ruensukon","Prame Srirungthum","Atchara Intarachit","Pawat Jiangthiranan","Cyrus Lok","Chua Wei Xun"]) assert.ok(!slide.includes(oldName),oldName);
  assert.match(slide,/val="FFFF00"/);
});

test("Proposal organization figure recognizes level-qualified manager roles", async () => {
  const { organizationLayout } = await import("../server/proposal-figures.js");
  const layout = organizationLayout([
    {label:"Project Manager Level 1",value:"Fixture PM"},
    {label:"Project Manager Assistant Level 1",value:"Fixture Assistant"},
    {label:"Consultant Level 2",value:"Fixture Consultant"}
  ]);
  assert.equal(layout.cards[0].role,"Project Manager Level 1");
  assert.deepEqual(layout.cards[0].names,["Fixture PM"]);
  assert.ok(layout.cards.find(card=>card.role==="Project Manager Assistant Level 1").y>layout.cards[0].y);
});

test("generated proposal exports the saved team and all activities under the edited phases", { skip: !fs.existsSync(TECHNICAL_PROPOSAL_TEMPLATE) }, async () => {
  const { manloadProposal, exportManloadProposal } = await import("../server/manload-proposal.js");
  const team = Array.from({length:6}, (_,i)=>({ display_name:"Fixture member "+i, role_title:"Consultant" }));
  const tasks = Array.from({length:17}, (_,i)=>({section_id:1,phase_code:"QA-"+i,phase_name:"Check "+i,mandays:0.5}));
  const draft = manloadProposal({id:"internal-id",client:"Old client"}, {
    manload_project_code:"CUSTOM-551",manload_customer_name:"Fixture & Co",offsite_scope:"Test offsite scope",onsite_scope:"Other option"
  }, [{id:1,section_name:"Evidence review",duration_days:12}], tasks, team,
  {worksheet:"offsiteSheet",durationDays:12,mandays:8.5,onsiteDays:0,offsiteDays:8.5});
  assert.ok(validateProposalDraft(JSON.stringify(draft)));
  const buffer=await exportManloadProposal(draft.fields);
  const zip=await JSZip.loadAsync(buffer);
  assert.doesNotMatch(await zip.file("word/settings.xml").async("string"), /attachedTemplate|updateFields/);
  assert.doesNotMatch(await zip.file("word/_rels/settings.xml.rels").async("string"), /attachedTemplate/);
  const xml=await zip.file("word/document.xml").async("string");
  assert.doesNotMatch(xml, /w:instrText|w:fldChar|w:fldSimple|w:dirty/);
  assert.match(xml,/w:hyperlink[^>]*w:anchor="_Toc/);
  assert.match(await zip.file("word/footer1.xml").async("string"), /PAGE/);
  const {value}=await mammoth.extractRawText({buffer});
  for(const text of ["CUSTOM-551","Fixture & Co","Test offsite scope","Check 16","Fixture member 5","12 days / 8.5 man-days"]) assert.ok(value.includes(text),text);
  assert.equal((value.match(/Test offsite scope/g)||[]).length,1,"scope is listed once in the scope table");
  assert.doesNotMatch(value,/internal-id|Old client|Other option|Cyrus Lok|System credentials for in-depth|Empyrion Digital/i);
  const confirmationRuns=[...xml.matchAll(/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g)].map(match=>match[0]).filter(run=>run.includes("TO BE CONFIRMED"));
  assert.ok(confirmationRuns.length,"missing source values remain visible for confirmation");
  assert.ok(confirmationRuns.every(run=>/<w:highlight\b(?=[^>]*\bw:val="yellow")/i.test(run)),"confirmation placeholders retain yellow highlighting");
});

test("synchronized Proposal Pack preserves saved data, matching activities, dates, contacts and all members", { skip: !fs.existsSync(TECHNICAL_PROPOSAL_TEMPLATE) }, async () => {
  const {manloadProposal,exportProposalPack,mergeManloadProposalEdits}=await import("../server/manload-proposal.js");
  const ExcelJS=(await import("exceljs")).default;
  const names=["Kick off meeting","Gap Assessment","Scope and set up roles and responsibilities","Review of ISMS Policies & Procedures","Risk Workshop, Assessment & Treatment Planning","Business Continuity Plan Draft Scenario & Test (TTX)","Internal Audit Workshop","Internal Audit","Internal Audit Report, CAR Process","Management Review","Objectives Measurement and Evaluation","Corrective Action (Internal Audit)","External Audit (Support)","Corrective Action (External Audit)","Close meeting"];
  const team=Array.from({length:6},(_,i)=>({display_name:"Pack Person "+(i+1),role_title:i===0?"Project Manager":i===1?"Project Manager Assistant":"Consultant"}));
  const tasks=names.map((phase_name,i)=>({section_id:i<3?1:i<6?2:i<12?3:4,phase_code:"PK"+(i+1),phase_name,mandays:i===0?1:i===14?5:4,onsite_days:i===0?1:i===14?5:4,offsite_days:0,start_date:"2026-11-27",end_date:"2026-11-30",workingDays:2,responsible_members:team[i%6].display_name,payment_terms:i===0?"25% on approval":""}));
  const draft=manloadProposal({id:"INTERNAL",client:"Old customer",name:"Pack project"},{manload_project_code:"PACK-2026",manload_customer_name:"Pack Client",manload_service_name:"ISO/IEC 27001:2022 Implement and Certification",onsite_scope:"Pack scope",prepared_by:"Pack Author",proposal_contact_name:team[0].display_name,proposal_contact_phone:"000-000-0000",proposal_contact_email:"fixture@example.invalid",deliverables:"Agreed report",in_scope_departments:"13"},[1,2,3,4].map(id=>({id,section_name:"Phase "+id,duration_days:id===1?30:40})),tasks,team,{worksheet:"onsiteSheet",durationDays:150,mandays:58,onsiteDays:58,offsiteDays:0});
  const changed=structuredClone(draft);
  changed.fields.find(f=>f.id==="reviewer").value="Confirmed reviewer";
  changed.fields.find(f=>f.id==="approver").value="Confirmed approver";
  const saved=mergeManloadProposalEdits(draft,changed);
  const tampered=structuredClone(saved);
  tampered.fields.find(f=>f.id==="member-0").value="Wrong person";
  assert.throws(()=>mergeManloadProposalEdits(saved,tampered),/Edit the Manload/);
  const zip=await JSZip.loadAsync(await exportProposalPack(saved));
  const docx=await zip.file("2.1 Technical Proposal.docx").async("nodebuffer");
  const {value}=await mammoth.extractRawText({buffer:docx});
  for(const text of ["PACK-2026","Pack Client","150 days / 58 man-days","1 man-day","25% on approval","Confirmed reviewer","Confirmed approver","fixture@example.invalid","Agreed report","Conduct a kick-off project meeting",...team.map(m=>m.display_name),...names])assert.ok(value.includes(text),text);
  assert.match(value,/Figure 2 illustrates ECQ’s project-management steps/);
  assert.match(value,/phase groups, activities, schedule and effort shown in the Manload/);
  assert.doesNotMatch(value,/six different phases|penetration testing|TrueCrypt/i);
  assert.doesNotMatch(value,/\b1 man-days\b|Old customer|INTERNAL –|Empyrion Digital|Cyrus Lok/);
  const doczip=await JSZip.loadAsync(docx);
  const xml=await doczip.file("word/document.xml").async("string");
  assert.match(xml,/Project timeline: PK1/);
  assert.match(xml,/w:highlight[^>]*w:val="yellow"/);
  const pptx=await JSZip.loadAsync(await zip.file("2.2 Organization Chart.pptx").async("nodebuffer"));
  const slide=await pptx.file("ppt/slides/slide1.xml").async("string");
  for(const m of team)assert.ok(slide.includes(m.display_name),m.display_name);
  assert.match(slide,/FBBCB6/);
  assert.match(slide,/FAECB4/);
  assert.match(slide,/FDE1BB/);
  assert.doesNotMatch(slide,/C3E5E5/); // No Key Account Executive is assigned in this fixture.
  const workbook=new ExcelJS.Workbook();
  await workbook.xlsx.load(await zip.file("2.3 Timeline.xlsx").async("nodebuffer"));
  const gantt=workbook.getWorksheet("ISO27001 V4");
  assert.equal(workbook.worksheets.length,1);
  assert.equal(gantt.getCell("E3").value,"Pack Client | PACK-2026");
  assert.equal(gantt.getCell("E9").value.toISOString().slice(0,10),"2026-11-27");
  assert.equal(gantt.getCell("F9").value.result.toISOString().slice(0,10),"2026-11-30");
  assert.equal(gantt.getCell("G9").value,2);
  const taskCodes=[];gantt.eachRow(row=>{if(/^PK\d+$/.test(String(row.getCell(1).value)))taskCodes.push(row.getCell(1).value);});
  assert.deepEqual(taskCodes,tasks.map(t=>t.phase_code));
  assert.equal(gantt.getCell("G8").value,30);
  assert.match(gantt.getCell("F9").value.formula,/WORKDAY/);
  assert.ok(gantt.conditionalFormattings.length);
  const timelineZip=await JSZip.loadAsync(await zip.file("2.3 Timeline.xlsx").async("nodebuffer"));
  assert.ok(timelineZip.file("xl/tables/table4.xml"));
  assert.ok(timelineZip.file("xl/drawings/drawing4.xml"));
  assert.equal(timelineZip.file("xl/worksheets/sheet1.xml"),null);
  assert.doesNotMatch(await timelineZip.file("xl/worksheets/sheet4.xml").async("string"),/Empyrion|#REF!/);

});

test("Word structural validation rejects empty table cells and orphaned bookmarks", async () => {
  const {assertProposalDocumentStructure}=await import("../server/manload-proposal.js");
  const {DOMParser}=await import("@xmldom/xmldom");
  const parse=body=>new DOMParser().parseFromString('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+'</w:body></w:document>',"application/xml");
  assert.throws(()=>assertProposalDocumentStructure(parse('<w:tbl><w:tr><w:tc><w:tcPr/></w:tc></w:tr></w:tbl>')),/missing closing paragraph/);
  assert.throws(()=>assertProposalDocumentStructure(parse('<w:p><w:bookmarkStart w:id="5" w:name="test"/></w:p>')),/bookmark ranges/);
  assert.doesNotThrow(()=>assertProposalDocumentStructure(parse('<w:tbl><w:tr><w:tc><w:p><w:bookmarkStart w:id="5" w:name="test"/><w:bookmarkEnd w:id="5"/></w:p></w:tc></w:tr></w:tbl>')));
});
