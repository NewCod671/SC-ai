import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { proposalPages } from "./proposal-pagination.js";

import { resolveWorkspaceTemplate } from "./template-paths.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const TECHNICAL_PROPOSAL_TEMPLATE = resolveWorkspaceTemplate("2.1 SC202512-03-ECQSG-Technical Proposal-V6.0.docx");
const MAIN_DOCUMENT = "word/document.xml";
const PARAGRAPH_RE = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
const RUN_RE = /<w:r\b[^>]*>[\s\S]*?<\/w:r>/g;

function decodeXml(value = "") {
  return String(value).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}
function encodeXml(value = "") {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function runText(run) {
  return [...run.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(match => decodeXml(match[1])).join("");
}
function hasYellowHighlight(properties) {
  return /<w:highlight\b(?=[^>]*\bw:val=["']yellow["'])[^>]*\/?\s*>/i.test(properties);
}
function isParagraphYellow(paragraph) {
  const properties=paragraph.match(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/i)?.[0]||"";
  const runProperties=properties.match(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/i)?.[0]||"";
  return hasYellowHighlight(runProperties);
}
function isYellow(run) {
  const properties=run.match(/<w:rPr\b[^>]*>[\s\S]*?<\/w:rPr>/i)?.[0]||"";
  return hasYellowHighlight(properties);
}
function paragraphText(paragraph) {
  return [...paragraph.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map(match => decodeXml(match[1])).join("");
}
function paragraphStyle(paragraph) {
  return paragraph.match(/<w:pStyle\b[^>]*\bw:val=["']([^"']+)["']/i)?.[1] || "";
}
function sectionFor(style, text, current) {
  const normalized=text.trim().replace(/\s+/g," ");
  if (/^Heading[1-4]$/i.test(style) && normalized) return normalized.slice(0,100);
  if (/^Document Status:/i.test(normalized)) return "Document Status";
  return current;
}
function getGroups(paragraph, paragraphIndex) {
  if(isParagraphYellow(paragraph))return [{id:"p"+paragraphIndex+"-g0",paragraphLevel:true,runs:[]}];
  const runs = [...paragraph.matchAll(RUN_RE)];
  const groups = [];
  let active = [];
  let groupIndex = 0;
  for (const match of runs) {
    const run = match[0];
    if (isYellow(run)) active.push({ run, start: match.index, end: match.index + run.length });
    else if (active.length) {
      groups.push({ id: `p${paragraphIndex}-g${groupIndex++}`, runs: active });
      active = [];
    }
  }
  if (active.length) groups.push({ id: `p${paragraphIndex}-g${groupIndex}`, runs: active });
  return groups;
}

export async function readTechnicalProposalTemplate() {
  if (!fs.existsSync(TECHNICAL_PROPOSAL_TEMPLATE)) throw new Error("The ECQ Technical Proposal reference template was not found in the Ref folder.");
  const zip = await JSZip.loadAsync(fs.readFileSync(TECHNICAL_PROPOSAL_TEMPLATE));
  const xml = await zip.file(MAIN_DOCUMENT).async("string");
  const fields = [];
  let section = "Cover";
  let paragraphIndex = 0;
  for (const match of xml.matchAll(PARAGRAPH_RE)) {
    const paragraph = match[0];
    const plainText = paragraphText(paragraph);
    section = sectionFor(paragraphStyle(paragraph), plainText, section);
    for (const group of getGroups(paragraph, paragraphIndex)) {
      const originalValue = group.paragraphLevel ? paragraphText(paragraph) : group.runs.map(item => runText(item.run)).join("");
      fields.push({
        id: group.id,
        section,
        label: originalValue.trim().replace(/\s+/g, " ").slice(0, 110) || `Editable text ${fields.length + 1}`,
        originalValue,
        value: originalValue
      });
    }
    paragraphIndex += 1;
  }
  return { templateName: path.basename(TECHNICAL_PROPOSAL_TEMPLATE), fields, highlightedFieldCount: fields.length };
}

function replaceRunText(run, value, clearHighlight) {
  let next = run;
  if (clearHighlight) next = next.replace(/<w:highlight\b[^>]*\/?\s*>/gi, "");
  const escaped = encodeXml(value);
  const textMatches = [...next.matchAll(/<w:t\b[^>]*>[\s\S]*?<\/w:t>/g)];
  if (textMatches.length) {
    let first = true;
    next = next.replace(/<w:t\b([^>]*)>[\s\S]*?<\/w:t>/g, (_all, attrs) => {
      if (first) {
        first = false;
        const preserve = /xml:space=/.test(attrs) ? attrs : `${attrs} xml:space="preserve"`;
        return `<w:t${preserve}>${escaped}</w:t>`;
      }
      return _all.replace(/>[\s\S]*?<\/w:t>/, "></w:t>");
    });
  } else if (value) {
    next = next.replace(/<\/w:r>$/, `<w:t xml:space="preserve">${escaped}</w:t></w:r>`);
  }
  return next;
}

function replaceParagraphText(paragraph,value) {
  const lines=String(value??"").split(/\r?\n/).map(encodeXml);
  const wordText=lines.map((line,index)=>(index?"<w:br/>":"")+'<w:t xml:space="preserve">'+line+'</w:t>').join("");
  let first=true;
  let next=paragraph.replace(/<w:t\b([^>]*)>[\s\S]*?<\/w:t>/g,(_all,attrs)=>{
    if(first){first=false;return wordText;}
    return '<w:t'+attrs+'></w:t>';
  });
  return next;
}

// The ECQ template carries an external attached template. The exported document
// already contains its styles and can use local TOC and page fields independently.
export async function detachProposalTemplate(zip) {
  const settingsPath = "word/settings.xml";
  const relationsPath = "word/_rels/settings.xml.rels";
  const settings = await zip.file(settingsPath).async("string");
  zip.file(settingsPath, settings.replace(/<w:(?:attachedTemplate|updateFields)\b[^>]*\/>/g, ""));
  const relations = zip.file(relationsPath);
  if (relations) {
    const xml = await relations.async("string");
    zip.file(relationsPath, xml.replace(/<Relationship\b(?=[^>]*\bType="[^"]*\/attachedTemplate")[^>]*\/>/g, ""));
  }
}

// This reference has only TOC and local PAGEREF fields in the document body.
// Materialize them after pagination, preserving result runs and internal hyperlinks.
// PAGE and NUMPAGES in the footers are intentionally left as native Word fields.
export function freezeProposalContents(doc) {
  const all=tag=>Array.from(doc.getElementsByTagName("w:"+tag));
  const fields=all("instrText");
  if(fields.some(n=>!/^\s*(TOC|PAGEREF)\b/i.test(n.textContent))||all("fldSimple").length)throw Error("Unexpected Proposal field; review the source template.");
  for(const n of [...fields,...all("fldChar")]){
    const r=n.parentNode;
    n.parentNode.removeChild(n);
    if(r.nodeName==="w:r"&&!Array.from(r.childNodes).some(c=>c.nodeType===1&&c.nodeName!=="w:rPr"))r.parentNode.removeChild(r);
  }
  for(const n of all("r"))n.removeAttribute("w:dirty");
}
export async function finalizeProposalContents(zip){
  const parser=new DOMParser(),serializer=new XMLSerializer();
  const doc=parser.parseFromString(await zip.file(MAIN_DOCUMENT).async("string"),"application/xml");
  const all=(n,t)=>Array.from(n.getElementsByTagName("w:"+t));
  const headings=[],cached=[];
  for(const link of all(doc,"hyperlink")){
    if(!all(link,"instrText").some(t=>/^\s*PAGEREF\b/i.test(t.textContent)))continue;
    const ts=all(link,"t"),last=ts.at(-1);
    if(!last)continue;
    headings.push(ts.slice(0,-1).map(t=>t.textContent).join(""));
    cached.push(last);last.textContent="";
  }
  freezeProposalContents(doc);
  zip.file(MAIN_DOCUMENT,serializer.serializeToString(doc));
  await detachProposalTemplate(zip);
  const pack=()=>zip.generateAsync({type:"nodebuffer",compression:"DEFLATE",compressionOptions:{level:6}});
  const pages=await proposalPages(await pack(),headings);
  cached.forEach((n,i)=>{n.textContent=pages[i]?String(pages[i]):"TBC";});
  zip.file(MAIN_DOCUMENT,serializer.serializeToString(doc));
  return pack();
}

export async function exportTechnicalProposalDocx(fields = []) {
  if (!fs.existsSync(TECHNICAL_PROPOSAL_TEMPLATE)) throw new Error("The ECQ Technical Proposal reference template was not found in the Ref folder.");
  const values = new Map((Array.isArray(fields) ? fields : []).filter(field => field && typeof field.id === "string").map(field => [field.id, String(field.value ?? "")]));
  const zip = await JSZip.loadAsync(fs.readFileSync(TECHNICAL_PROPOSAL_TEMPLATE));
  const file = zip.file(MAIN_DOCUMENT);
  if (!file) throw new Error("The reference proposal is missing word/document.xml.");
  let xml = await file.async("string");
  let paragraphIndex = 0;
  xml = xml.replace(PARAGRAPH_RE, paragraph => {
    const currentParagraphIndex = paragraphIndex++;
    if(isParagraphYellow(paragraph)){
      const id="p"+currentParagraphIndex+"-g0";
      return values.has(id)?replaceParagraphText(paragraph,values.get(id)):paragraph;
    }
    let groupIndex = 0, activeGroupId = null, firstRunInGroup = false;
    return paragraph.replace(RUN_RE, run => {
      if (isYellow(run)) {
        if (activeGroupId === null) {
          activeGroupId = "p"+currentParagraphIndex+"-g"+groupIndex++;
          firstRunInGroup = true;
        }
        if (!values.has(activeGroupId)) {
          firstRunInGroup = false;
          return run;
        }
        const replacement = replaceRunText(run, firstRunInGroup ? values.get(activeGroupId) : "", false);
        firstRunInGroup = false;
        return replacement;
      }
      activeGroupId = null;
      firstRunInGroup = false;
      return run;
    });
  });
  zip.file(MAIN_DOCUMENT, xml);
  return finalizeProposalContents(zip);
}


export function chunkProposalFields(fields = [], chunkSize = 16) {
  const size = Math.max(1, Math.floor(Number(chunkSize) || 16));
  const chunks = [];
  for (let index = 0; index < fields.length; index += size) chunks.push(fields.slice(index, index + size));
  return chunks;
}

export function parseProposalFieldUpdates(responseText, allowedFieldIds = []) {
  const text = String(responseText || "").replace(/^\s*\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60\s*$/i, "").trim();
  const allowed = new Set(allowedFieldIds);
  let parsed = null;
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0, quoted = false, escaped = false;
    for (let index = start; index < text.length; index++) {
      const char = text[index];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
        continue;
      }
      if (char === '"') quoted = true;
      else if (char === "{") depth++;
      else if (char === "}" && --depth === 0) {
        try { parsed = JSON.parse(text.slice(start, index + 1)); } catch { parsed = null; }
        break;
      }
    }
    if (parsed) break;
  }
  const updates = parsed?.updates;
  if (!updates || typeof updates !== "object" || Array.isArray(updates)) return null;
  const safe = {};
  for (const [id, value] of Object.entries(updates)) {
    if (allowed.has(id) && typeof value === "string") safe[id] = value.slice(0, 12000);
  }
  return safe;
}

export function parseProposalDraft(content) {
  try {
    const parsed = JSON.parse(String(content || ""));
    if (!["ecq-technical-proposal/v1","ecq-technical-proposal/v2"].includes(parsed?.schema) || !Array.isArray(parsed.fields)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function validateProposalDraft(content) {
  const parsed = parseProposalDraft(content);
  if (!parsed || parsed.fields.length > (parsed.schema.endsWith("/v2") ? 5000 : 400) || parsed.fields.some(field => !field || typeof field.id !== "string" || typeof field.value !== "string" || field.value.length > (parsed.schema.endsWith("/v2") ? 24000 : 12000))) return null;
  if (new Set(parsed.fields.map(field=>field.id)).size!==parsed.fields.length) return null;
  return parsed;
}
