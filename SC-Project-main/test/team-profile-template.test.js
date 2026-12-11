import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {DOMParser} from "@xmldom/xmldom";
import {exportTeamProfileTemplate} from "../server/team-profile-template.js";
test("Team Profile uses source cover and selected current profile only; preserves image links and TOC",async()=>{
  const pixel=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/XgAAAABJRU5ErkJggg==","base64");
  const buffer=await exportTeamProfileTemplate({project:{id:"FIXTURE-TP",name:"New service",client:"New customer"},plan:{prepared_by:"New preparer"},team:[{display_name:"New Staff",role_title:"Internship Level 1",biography:"Current biography",education:"Current education",experience:"Current experience",skills:["Current skill"],qualifications:"Current certification",certificates:[{original_name:"test.png",bytes:pixel}]}]});
  const z=await JSZip.loadAsync(buffer,{checkCRC32:true});
  const parse=async p=>new DOMParser().parseFromString(await z.file(p).async("string"),"application/xml");
  const d=await parse("word/document.xml"),rels=await parse("word/_rels/document.xml.rels");
  const t=Array.from(d.getElementsByTagName("w:t")).map(n=>n.textContent).join(" ");
  assert.ok(Array.from(d.getElementsByTagName("w:highlight")).some(node=>node.getAttribute("w:val")==="yellow"),"preserve the source template's yellow review highlights");
  const toc=Array.from(d.getElementsByTagName("w:sdt")).find(node=>Array.from(node.getElementsByTagName("w:t")).some(text=>text.textContent==="SECURITY COMPLIANCE"));
  const tocParas=Array.from(toc.getElementsByTagName("w:p"));
  const tocEntries=tocParas.filter(node=>Array.from(node.getElementsByTagName("w:t")).map(text=>text.textContent).join("").includes("PROFILE OF NEW STAFF"));
  assert.equal(tocEntries.length,1,"include only the selected member in the generated table of contents");
  assert.equal(toc.getElementsByTagName("w:hyperlink").length,0,"remove active hyperlinks from every table-of-contents entry");
  assert.ok(Array.from(tocEntries[0].getElementsByTagName("w:highlight")).some(highlight=>highlight.getAttribute("w:val")==="yellow"),"preserve yellow highlighting on generated table-of-contents entries");
  assert.ok(!Array.from(tocEntries[0].getElementsByTagName("w:t")).map(text=>text.textContent).join("").includes("LEVEL 1"),"omit numeric levels from table-of-contents role labels");
  const tocTitleRun=Array.from(tocEntries[0].getElementsByTagName("w:r")).find(run=>Array.from(run.getElementsByTagName("w:t")).some(text=>text.textContent));
  assert.equal(tocTitleRun.getElementsByTagName("w:color")[0]?.getAttribute("w:val"),"000000","match the reference TOC's black member labels");
  assert.equal(tocTitleRun.getElementsByTagName("w:u")[0]?.getAttribute("w:val"),"none","remove the default blue hyperlink underline from member labels");
  const complianceRow=tocParas.find(node=>Array.from(node.getElementsByTagName("w:t")).map(text=>text.textContent).join("").includes("SECURITY COMPLIANCE"));
  assert.equal(complianceRow.getElementsByTagName("w:color")[0]?.getAttribute("w:val"),"000000","render the former blue link as black plain text");
  assert.equal(complianceRow.getElementsByTagName("w:u")[0]?.getAttribute("w:val"),"none","remove underline from the former link");
  for(const node of tocParas){const spacing=node.getElementsByTagName("w:spacing")[0];assert.notEqual(spacing?.getAttribute("w:after"),"0","retain the reference template's TOC row spacing");}
  assert.ok(!tocParas.some(node=>!Array.from(node.getElementsByTagName("w:t")).map(text=>text.textContent).join("").trim()),"remove blank paragraphs from the table of contents");
  for(const para of tocParas.filter(node=>Array.from(node.getElementsByTagName("w:instrText")).some(instr=>instr.textContent.includes("PAGEREF")))){
    const fieldText=Array.from(para.getElementsByTagName("w:t")).at(-1);
    assert.equal(fieldText?.parentNode.getElementsByTagName("w:webHidden").length,0,"page number runs must not be hidden in document exports");
  }
  const profileHeadings=Array.from(d.getElementsByTagName("w:p")).map(node=>Array.from(node.getElementsByTagName("w:t")).map(text=>text.textContent).join("")).filter(text=>text.includes("PROFILE OF NEW STAFF"));
  assert.ok(profileHeadings.length>=2&&profileHeadings.every(text=>!text.includes("LEVEL 1")),"omit numeric levels from the TOC and profile heading pages");
  for(const v of ["New customer","FIXTURE-TP","Versions 1.0","New preparer","NEW STAFF","Current biography","Current education","Current experience","Current skill","Current certification"])assert.ok(t.includes(v),v);
  assert.doesNotMatch(t,/Empyrion Digital|PRAME SRIRUNGTHUM|JAY-BERNIE|SC202512-03-ECQSG/i);
  const ids=new Set(Array.from(rels.getElementsByTagName("Relationship")).map(r=>r.getAttribute("Id")));
  for(const el of Array.from(d.getElementsByTagName("*")))for(const a of Array.from(el.attributes||[]))if(a.namespaceURI==="http://schemas.openxmlformats.org/officeDocument/2006/relationships")assert.ok(ids.has(a.value),a.value);
  assert.equal(Object.keys(z.files).filter(p=>p.startsWith("word/media/team-profile-")).length,1);
  assert.ok(z.file("word/media/image1.jpeg"));assert.ok(z.file("word/media/image3.png"));
  assert.match(await z.file("word/document.xml").async("string"),/PAGEREF _TeamProfile1/);
  assert.doesNotMatch(await z.file("word/document.xml").async("string"),/PAGEREF _TeamProfile1 \\h/);
  assert.ok(!Object.keys(z.files).some(p=>p.startsWith("customXml/")));
});
