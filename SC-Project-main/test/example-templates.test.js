import assert from "node:assert/strict";
import test from "node:test";
import JSZip from "jszip";
import { editExampleTemplate } from "../server/example-templates.js";

test("Word replacements only edit the selected highlighted text", async () => {
  const part = "word/document.xml";
  const fixed = "<w:r><w:t>Fixed text</w:t></w:r>";
  const yellow = '<w:r><w:rPr><w:b/><w:highlight w:val="yellow"/></w:rPr><w:t>Example</w:t></w:r>';
  const xml = `<w:document><w:p>${fixed}${yellow}</w:p></w:document>`;
  const zip = new JSZip();
  zip.file(part, xml);
  zip.file("word/styles.xml","styles");
  const source = await zip.generateAsync({type:"nodebuffer"});
  const {fields,buffer:unchanged} = await editExampleTemplate(source,"docx");
  assert.equal(fields.length,1);
  assert.deepEqual(unchanged,source);
  const {buffer} = await editExampleTemplate(source,"docx",{[fields[0].id]:"A & B"});
  const output = await JSZip.loadAsync(buffer);
  assert.equal(await output.file(part).async("string"),xml.replace("Example","A &amp; B"));
  assert.equal(await output.file("word/styles.xml").async("string"),"styles");
  await assert.rejects(editExampleTemplate(source,"docx",{"invalid-field":"New"}),/missing/);
});

test("PowerPoint keeps shape formatting and leaves other slide parts untouched", async () => {
  const part = "ppt/slides/slide1.xml";
  const xml = '<a:p><a:r><a:rPr sz="1400"><a:highlight><a:srgbClr val="FFFF00"/></a:highlight></a:rPr><a:t>Customer</a:t></a:r><a:r><a:t>Static</a:t></a:r></a:p>';
  const zip = new JSZip();
  zip.file(part,xml);
  zip.file("ppt/slideMasters/slideMaster1.xml","master");
  const source=await zip.generateAsync({type:"nodebuffer"});
  const {fields}=await editExampleTemplate(source,"pptx");
  assert.equal(fields.length,1);
  const {buffer}=await editExampleTemplate(source,"pptx",{[fields[0].id]:"Project <A>"});
  const output=await JSZip.loadAsync(buffer);
  assert.equal(await output.file(part).async("string"),xml.replace("Customer","Project &lt;A&gt;"));
  assert.equal(await output.file("ppt/slideMasters/slideMaster1.xml").async("string"),"master");
});

test("Excel changes only the highlighted input cell and preserves the formula and styles", async () => {
  const part="xl/worksheets/sheet1.xml";
  const styles='<styleSheet><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills><cellXfs count="2"><xf fillId="0"/><xf fillId="1"/></cellXfs></styleSheet>';
  const xml='<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>7</v></c><c r="B1" s="1"><f>A1*2</f><v>14</v></c><c r="C1" s="0"><v>21</v></c></row></sheetData></worksheet>';
  const zip=new JSZip();
  zip.file("xl/styles.xml",styles);
  zip.file("xl/workbook.xml",'<workbook><calcPr calcId="1"/></workbook>');
  zip.file(part,xml);
  const source=await zip.generateAsync({type:"nodebuffer"});
  const {fields}=await editExampleTemplate(source,"xlsx");
  assert.deepEqual(fields.map(field=>field.label),["A1"]);
  const {buffer}=await editExampleTemplate(source,"xlsx",{[fields[0].id]:"9"});
  const output=await JSZip.loadAsync(buffer);
  assert.equal(await output.file(part).async("string"),xml.replace("<v>7</v>","<v>9</v>"));
  assert.equal(await output.file("xl/styles.xml").async("string"),styles);
  assert.equal(await output.file("xl/workbook.xml").async("string"),'<workbook><calcPr calcId="1" fullCalcOnLoad="1"/></workbook>');
});

test("Example Proposal downloads omit the external template even with no field edits", async () => {
  const zip = new JSZip();
  zip.file("word/document.xml", "<w:document><w:p><w:r><w:t>Proposal</w:t></w:r></w:p></w:document>");
  zip.file("word/settings.xml", '<w:settings><w:attachedTemplate r:id="rId1"/><w:updateFields w:val="true"/></w:settings>');
  zip.file("word/_rels/settings.xml.rels", '<Relationships><Relationship Id="rId1" Type="urn:test/attachedTemplate" Target="file:///sample.dotm" TargetMode="External"/></Relationships>');
  const {buffer} = await editExampleTemplate(await zip.generateAsync({type:"nodebuffer"}),"docx",{},"proposal");
  const result = await JSZip.loadAsync(buffer);
  assert.doesNotMatch(await result.file("word/settings.xml").async("string"), /attachedTemplate|updateFields/);
  assert.doesNotMatch(await result.file("word\/_rels\/settings.xml.rels").async("string"), /External/);
});
