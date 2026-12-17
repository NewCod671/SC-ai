import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { detachProposalTemplate } from "./proposal-template.js";

const exampleRoot = fileURLToPath(new URL("../../Example/", import.meta.url));
const reportRoot = fileURLToPath(new URL("../../report/", import.meta.url));

export const exampleTemplates = {
  manload: { prefix:"1. ", extension:"xlsx", label:"Manloading Plan & Tracking" },
  proposal: { directory:"2.Proposal", prefix:"2.1 ", extension:"docx", label:"Technical Proposal" },
  org_chart: { directory:"2.Proposal", prefix:"2.2 ", extension:"pptx", label:"Organization Chart" },
  timeline: { directory:"2.Proposal", prefix:"2.3 ", extension:"xlsx", label:"Timeline" },
  team_profile: { prefix:"3. ", extension:"docx", label:"Team Profile" },
  kickoff: { prefix:"4. ", extension:"pptx", label:"Project Kick-off" },
  audit_plan: { prefix:"5. ", extension:"docx", label:"Internal Audit Plan" },
  audit_checklist: { directory:"6.Audit Doc", prefix:"6.1 ", extension:"xlsx", label:"Internal Audit Checklist" },
  close_meeting: { prefix:"7. ", extension:"pptx", label:"Closing Meeting" },
  audit_report: { prefix:"8. ", extension:"docx", label:"Internal Audit Report" },
  car_form: { prefix:"9. ", extension:"xlsx", label:"Corrective Action Request" },
  isms_manual: { directory:"10.Policy, Procedure", prefix:"10.1 ", extension:"docx", label:"ISMS Manual" },
  policy: { directory:"10.Policy, Procedure", prefix:"10.2 ", extension:"docx", label:"IT Security Policy" },
  procedure: { directory:"10.Policy, Procedure", prefix:"10.3 ", extension:"docx", label:"Internal Audit Procedure" },
  user_access_procedure: { directory:"10.Policy, Procedure", prefix:"10.4 ", extension:"docx", label:"User Access Management Procedure" }
};

const textPart = { docx:/^word\/(?:document|header\d+|footer\d+)\.xml$/, pptx:/^ppt\/slides\/slide\d+\.xml$/ };
const yellow = /^(?:FF)?FFFF00$/i;
const xmlEntity = /&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi;
function decode(text) {
  return text.replace(xmlEntity, (match, entity) => {
    if (entity.startsWith("#")) {
      const value = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2),16) : Number(entity.slice(1));
      return value > 0 && value <= 0x10FFFF ? String.fromCodePoint(value) : match;
    }
    return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'"}[entity.toLowerCase()] ?? match;
  });
}
function encode(text) {
  return text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
}

function editTextPart(xml, extension, part, fields, values) {
  const prefix = extension === "docx" ? "w" : "a";
  const paragraphs = new RegExp(`<${prefix}:p\\b[^>]*>[\\s\\S]*?<\\/${prefix}:p>`, "g");
  const runs = new RegExp(`<${prefix}:r\\b[^>]*>[\\s\\S]*?<\\/${prefix}:r>`, "g");
  const text = new RegExp(`<${prefix}:t(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${prefix}:t>`, "g");
  const highlight = extension === "docx" ? /<w:highlight\b[^>]*\bw:val=["']yellow["'][^>]*>/i :
    /<a:highlight\b[^>]*>\s*<a:srgbClr\b[^>]*\bval=["']FFFF00["'][^>]*>[\s\S]*?<\/a:highlight>/i;
  let paragraphIndex = 0;
  return xml.replace(paragraphs, paragraph => {
    const position = paragraphIndex++;
    const paragraphProperties = paragraph.match(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/)?.[0] || "";
    const paragraphHighlighted = extension === "docx" && highlight.test(paragraphProperties);
    const matches = [...paragraph.matchAll(runs)];
    const groups = [];
    let group = null;
    for (const run of matches) {
      const properties = run[0].match(new RegExp(`<${prefix}:rPr\\b[^>]*>[\\s\\S]*?<\\/${prefix}:rPr>`))?.[0] || "";
      if (paragraphHighlighted || highlight.test(properties)) {
        if (!group || (!paragraphHighlighted && group.at(-1).index + group.at(-1)[0].length !== run.index)) groups.push(group = []);
        group.push(run);
      } else group = null;
    }
    const edits = [];
    groups.forEach((group, index) => {
      const original = group.flatMap(run => [...run[0].matchAll(text)].map(match => decode(match[1]))).join("");
      if (!original.trim()) return;
      const id = `${part}:${position}:${index}`;
      const label = [...paragraph.matchAll(text)].map(match => decode(match[1])).join("");
      fields.push({id, part, label:label.slice(0,180), sample:original});
      if (!values.has(id)) return;
      let pending = encode(values.get(id));
      if (extension === "docx") pending = pending.replace(/\r?\n/g, '</w:t><w:br/><w:t xml:space="preserve">');
      for (const run of group) {
        let replacement = run[0].replace(text, (full, contents) => {
          const updated = full.slice(0, full.indexOf(">") + 1) + pending + `</${prefix}:t>`;
          pending = "";
          return updated;
        });
        edits.push({start:run.index,end:run.index+run[0].length,replacement});
      }
    });
    for (const edit of edits.reverse()) paragraph=paragraph.slice(0,edit.start)+edit.replacement+paragraph.slice(edit.end);
    return paragraph;
  });
}

async function editWorkbook(zip, fields, values, templateType) {
  const styles = await zip.file("xl/styles.xml").async("string");
  const section = (tag) => styles.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`))?.[1] || "";
  const fills = [...section("fills").matchAll(/<fill\b[^>]*>[\s\S]*?<\/fill>/g)];
  const yellowFills = new Set(fills.flatMap(([fill],index) => {
    const rgb = fill.match(/<fgColor\b[^>]*\brgb=["']([^"']+)["']/i)?.[1];
    return rgb && yellow.test(rgb) ? [index] : [];
  }));
  const styleIds = new Set([...section("cellXfs").matchAll(/<xf\b[^>]*>/g)].flatMap(([tag],index) => {
    const id = Number(tag.match(/\bfillId="(\d+)"/)?.[1] || 0);
    return yellowFills.has(id) ? [String(index)] : [];
  }));
  const shared = await zip.file("xl/sharedStrings.xml")?.async("string") || "";
  const strings = [...shared.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(([,inner]) => [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(([,text]) => decode(text)).join(""));
  for (const part of Object.keys(zip.files).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))) {
    const file=zip.file(part);
    const xml=await file.async("string");
    const cells = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    const cellText = (attrs,body="") => {
      const raw=body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      const type=attrs.match(/\bt="([^"]+)"/)?.[1];
      return type==="s" ? strings[Number(raw)] || "" : type==="inlineStr" ? [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(([,text])=>decode(text)).join("") : decode(raw||"");
    };
    const manloadTaskCodes = new Map();
    if (templateType === "manload") {
      for (const [,attrs,body] of xml.matchAll(cells)) {
        const row=attrs.match(/\br="A(\d+)"/)?.[1];
        if (row) manloadTaskCodes.set(row,cellText(attrs,body).trim());
      }
    }
    const next=xml.replace(cells,(whole,attrs,body="")=>{
      const address = attrs.match(/\br="([A-Z]+\d+)"/)?.[1];
      const style = attrs.match(/\bs="(\d+)"/)?.[1];
      const manloadRole = templateType === "manload" && /^(F|H|J|L)13$/.test(address || "");
      if (!address || (!styleIds.has(style) && !manloadRole) || /<f\b/.test(body)) return whole;
      const type=attrs.match(/\bt="([^"]+)"/)?.[1];
      const raw=body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      const sample = cellText(attrs,body);
      const id = `${part}:${address}`;
      const allocationRow = templateType==="manload" ? address.match(/^[F-M](1[5-9]|2[0-9]|3[0-3])$/)?.[1] : null;
      const taskCode = allocationRow ? manloadTaskCodes.get(allocationRow) : "";
      const numeric = Boolean(taskCode) || raw!==undefined && (!type||type==="n");
      fields.push({id,part,label:address,sample,numeric,...(taskCode?{taskCode}:{})});
      if (!values.has(id)) return whole;
      const value=values.get(id);
      const cellAttrs=attrs.replace(/\s+t="[^"]+"/,"");
      if (value==="") return `<c${cellAttrs}/>`;
      if (numeric) {
        if (!/^-?\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error(`Enter a valid number in ${address}.`);
        return `<c${cellAttrs}><v>${value}</v></c>`;
      }
      return `<c${cellAttrs} t="inlineStr"><is><t xml:space="preserve">${encode(value)}</t></is></c>`;
    });
    if (next!==xml) zip.file(part,next,{createFolders:false});
  }
  const workbook = zip.file("xl/workbook.xml");
  if (values.size && workbook) {
    const xml = await workbook.async("string");
    const next = xml.replace(/<calcPr\b([^>]*?)(\/?>)/, (_tag, attrs, ending) =>
      `<calcPr${attrs.replace(/\s+fullCalcOnLoad="[^"]*"/g,"")} fullCalcOnLoad="1"${ending}`);
    if (next !== xml) zip.file("xl/workbook.xml",next,{createFolders:false});
  }
}

export async function openExampleTemplate(type) {
  const config = exampleTemplates[type];
  if (!config) throw new Error("This workflow has no editable Example template.");
  const candidateFolders = [
    path.join(exampleRoot, config.directory || ""),
    exampleRoot,
    reportRoot
  ];
  for (const folder of candidateFolders) {
    if (!existsSync(folder)) continue;
    const matches = (await fs.readdir(folder)).filter(name => name.startsWith(config.prefix) && name.endsWith("." + config.extension));
    if (matches.length === 1) {
      const file = matches[0];
      return { file, extension: config.extension, bytes: await fs.readFile(path.join(folder, file)) };
    }
    if (matches.length > 1) throw new Error("The Example template is missing or ambiguous.");
  }
  if (type === "close_meeting") {
    for (const folder of new Set(candidateFolders)) {
      if (!existsSync(folder)) continue;
      const files = (await fs.readdir(folder)).filter(name => name.startsWith(config.prefix) && /\.pdf$/i.test(name));
      if (files.length === 1) return {file:files[0], extension:"pdf", bytes:await fs.readFile(path.join(folder,files[0]))};
    }
  }
  throw new Error("The Example template is missing or ambiguous.");
}

export async function editExampleTemplate(bytes, extension, replacements={}, type) {
  const revision = createHash("sha256").update(bytes).digest("hex");
  const values=new Map(Object.entries(replacements));
  const fields=[];
  const zip=await JSZip.loadAsync(bytes);
  if(extension==="xlsx") await editWorkbook(zip,fields,values,type);
  else {
    for (const part of Object.keys(zip.files).filter(name=>textPart[extension]?.test(name))) {
      const file=zip.file(part);
      const xml=await file.async("string");
      const next=editTextPart(xml,extension,part,fields,values);
      if (next!==xml) zip.file(part,next,{createFolders:false});
    }
  }
  const allowed=new Set(fields.map(field=>field.id));
  if ([...values.keys()].some(key=>!allowed.has(key))) throw new Error("A selected field is missing from the Example template.");
  const proposal = extension === "docx" && type === "proposal";
  if (proposal) await detachProposalTemplate(zip);
  return {revision,fields,buffer:values.size || proposal ? await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"}) : bytes};
}
