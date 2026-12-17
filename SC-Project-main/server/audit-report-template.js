import fs from "node:fs";
import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { resolveWorkspaceTemplate } from "./template-paths.js";

const source = resolveWorkspaceTemplate("8. SC202512-03-ECQSG-InternalAuditReport-V1.docx");
const pending = "[TO BE CONFIRMED]";
const all = (node, tag) => Array.from(node.getElementsByTagName("w:" + tag));
const text = node => all(node,"t").map(t=>t.textContent).join("");
const remove = node => node.parentNode.removeChild(node);
const parse = xml => new DOMParser().parseFromString(xml, "application/xml");
const serialize = doc => new XMLSerializer().serializeToString(doc);

function write(p, value) {
  // Only replace text runs explicitly marked yellow by the template author.
  const nodes = all(p,"r").filter(run =>
    all(run,"highlight").some(mark => mark.getAttribute("w:val") === "yellow")
  ).flatMap(run => all(run,"t"));
  if (!nodes.length) return;
  nodes[0].textContent = String(value ?? pending);
  for (const rest of nodes.slice(1)) rest.textContent = "";
}

function workingGroup(slots, people) {
  const names = people?.length ? people : [pending];
  const last = slots.at(-1);
  for (let i=slots.length; i<names.length; i++) {
    const copy = last.cloneNode(true);
    copy.removeAttribute("w14:paraId");
    copy.removeAttribute("w14:textId");
    last.parentNode.insertBefore(copy,slots.at(-1).nextSibling);
    slots.push(copy);
  }
  slots.forEach((p,i)=> i<names.length ? write(p,names[i]) : remove(p));
}

function fillRow(row, values) {
  all(row,"tc").forEach((cell,i)=>{
    const [first,...others] = all(cell,"p");
    if (Array.isArray(values[i])) {
      [first,...others].forEach((paragraph,index)=>write(paragraph,values[i][index]));
      return;
    }
    write(first,values[i]);
    others.forEach(remove);
  });
  for (const node of all(row,"trHeight")) remove(node);
  for (const p of all(row,"p")) {
    p.removeAttribute("w14:paraId");
    p.removeAttribute("w14:textId");
  }
}

function reportData(markdown) {
  const fields = new Map(), findings = [], summary = [], conclusion = [], extra = [];
  let section = "", finding;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim().replace(/^[-*]\s+/,"").replaceAll("**","");
    if (!line) continue;
    if (line.startsWith("## ")) {
      section = line.slice(3).toLowerCase();
      finding = null;
    } else if (line.startsWith("### ")) {
      const [control,grade] = line.slice(4).split(/\s+—\s+/);
      finding = {control,grade,details:[]};
      findings.push(finding);
    } else if (section.includes("finding") && raw.trim().startsWith("|")) {
      const trimmed = raw.trim();
      if (!/^\|?\s*:?-{2,}(?:\s*\|\s*:?-{2,})*\s*\|?$/.test(trimmed)) {
        const cells = trimmed.replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
        if (cells.length >= 4 && !/^no$/i.test(cells[0])) {
          const [, clause, result, evidence, impactCell = ""] = cells;
          const riskImpact = impactCell.match(/^Risk\s*[:—]\s*(.+?)\s*(?:·|\|)\s*Impact\s*[:—]\s*(.+)$/i);
          findings.push({
            control: clause,
            grade: result,
            details: [evidence],
            risk: riskImpact ? riskImpact[1].trim() : (impactCell || pending),
            impact: riskImpact ? riskImpact[2].trim() : pending
          });
        }
      }
    } else if (finding) {
      const detail = line.match(/^(Risk|Impact) — (.+)$/i);
      if (detail) finding[detail[1].toLowerCase()] = detail[2];
      else finding.details.push(line);
    } else if (section.includes("summary")) summary.push(line);
    else if (section.includes("conclusion")) conclusion.push(line);
    else {
      const match = line.match(/^(.+?)\s*(?:—|:)\s+(.+)$/);
      if (!match) extra.push(line);
      else {
        const key = match[1].toLowerCase();
        fields.set(key,[fields.get(key),match[2]].filter(Boolean).join(" · "));
      }
    }
  }
  return {fields,findings,summary,conclusion,extra};
}

async function updateCharts(zip, summary, chartParagraph) {
  let complete = true;
  for (const [index,label] of ["Clauses","Annex A"].entries()) {
    const line = summary.find(s=>s.startsWith(label+" results"));
    const counts = line?.split("—").at(-1).match(/\d+/g);
    const path = "word/charts/chart"+(index+1)+".xml";
    const chart = parse(await zip.file(path).async("string"));
    const cache = chart.getElementsByTagName("c:numCache")[0];
    if (counts?.length !== 4) complete=false;
    Array.from(cache.getElementsByTagName("c:v")).forEach((v,i)=>{v.textContent=counts?.[i] || "0"});
    Array.from(chart.getElementsByTagName("c:externalData")).forEach(remove);
    zip.file(path,serialize(chart));
    zip.remove("word/charts/_rels/chart"+(index+1)+".xml.rels");
  }
  if (!complete) remove(chartParagraph);
}

function xmlEsc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function insertOverview(doc, anchor, summary) {
  const groups = new Map();
  for (const line of summary) {
    const match = line.match(/^Section (A?\d+) — (.+)$/);
    if (!match) continue;
    const values = match[2].split("/").map(Number);
    if (values.length === 5 && values.every(Number.isSafeInteger)) groups.set(match[1], values);
  }
  if (!groups.size) {
    write(anchor, "[TO BE CONFIRMED]");
    return;
  }
  const labels = {
    "4": "Context", "5": "Leadership", "6": "Planning", "7": "Support",
    "8": "Operation", "9": "Performance", "10": "Improvement",
    A5: "Organizational", A6: "People", A7: "Physical", A8: "Technological"
  };
  const widths = [2300, 760, 880, 740, 1040, 1040, 1640];
  const grid = widths.map(w => `<w:gridCol w:w="${w}"/>`).join("");
  const borderXml =
    '<w:tblBorders>' +
    '<w:top w:val="single" w:sz="4" w:space="0" w:color="CFD8DC"/>' +
    '<w:left w:val="single" w:sz="4" w:space="0" w:color="CFD8DC"/>' +
    '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="CFD8DC"/>' +
    '<w:right w:val="single" w:sz="4" w:space="0" w:color="CFD8DC"/>' +
    '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="CFD8DC"/>' +
    '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="CFD8DC"/>' +
    '</w:tblBorders>';
  const noBorderXml =
    '<w:tblBorders>' +
    '<w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
    '<w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
    '<w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
    '<w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
    '<w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>' +
    '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="FFFFFF"/>' +
    '</w:tblBorders>';
  const cellMarXml =
    '<w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/>' +
    '<w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar>';

  const makeCell = ({ text: val, width, span = 1, fill = "FFFFFF", fg = "000000", bold = false, italic = false, align = "center", sz = 16 }) =>
    `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${width}"/>` +
    (span > 1 ? `<w:gridSpan w:val="${span}"/>` : "") +
    `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/><w:vAlign w:val="center"/></w:tcPr>` +
    `<w:p><w:pPr><w:spacing w:before="20" w:after="20"/><w:jc w:val="${align}"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>` +
    (bold ? "<w:b/>" : "") + (italic ? "<w:i/>" : "") +
    `<w:color w:val="${fg}"/><w:sz w:val="${sz}"/></w:rPr>` +
    `<w:t xml:space="preserve">${xmlEsc(val)}</w:t></w:r></w:p></w:tc>`;

  const makeTable = (rowsXml, borders = borderXml) =>
    parse(
      `<w:tbl xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:tblPr><w:tblW w:w="8400" w:type="dxa"/><w:jc w:val="center"/><w:tblLayout w:type="fixed"/>${borders}${cellMarXml}</w:tblPr>` +
      `<w:tblGrid>${grid}</w:tblGrid>${rowsXml.join("")}</w:tbl>`
    );

  const bannerRow = (title, fill) =>
    `<w:tr><w:trPr><w:cantSplit/></w:trPr>${makeCell({ text: title, width: 8400, span: 7, fill, fg: "FFFFFF", bold: true, align: "left", sz: 18 })}</w:tr>`;
  const headerRow = headers =>
    `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${headers.map((h, i) => makeCell({ text: h, width: widths[i], fill: "1A237E", fg: "FFFFFF", bold: true, align: "center", sz: 16 })).join("")}</w:tr>`;

  const dataRow = (label, v, zebraBg, lastCell) => {
    const numCells = [
      { text: label, fill: zebraBg, fg: "000000", bold: false, align: "left" },
      { text: v[0], fill: zebraBg, fg: "000000", bold: true, align: "center" },
      { text: v[1], fill: "E8F5E9", fg: "2E7D32", bold: true, align: "center" },
      v[2] > 0 ? { text: v[2], fill: "E3F2FD", fg: "1565C0", bold: true, align: "center" } : { text: v[2], fill: zebraBg, fg: "000000", bold: false, align: "center" },
      v[3] > 0 ? { text: v[3], fill: "FFF8E1", fg: "F57F17", bold: true, align: "center" } : { text: v[3], fill: zebraBg, fg: "000000", bold: false, align: "center" },
      v[4] > 0 ? { text: v[4], fill: "FFEBEE", fg: "C62828", bold: true, align: "center" } : { text: v[4], fill: zebraBg, fg: "000000", bold: false, align: "center" },
      lastCell
    ];
    return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${numCells.map((c, i) => makeCell({ ...c, width: widths[i], sz: 16 })).join("")}</w:tr>`;
  };

  const total = keys => keys.reduce((sum, k) => sum.map((v, i) => v + groups.get(k)[i]), [0, 0, 0, 0, 0]);
  const pctNum = (part, whole) => (whole ? Math.round((part * 100) / whole) : 0);
  const percent = v => (v[0] ? `${pctNum(v[1], v[0])}%` : "—");
  const keys = Object.keys(labels).filter(k => groups.has(k));
  const clauses = keys.filter(k => !k.startsWith("A"));
  const annex = keys.filter(k => k.startsWith("A"));
  const columns = ["Total", "Comply", "OFI", "NC-Minor", "NC-Major"];

  const clauseTotals = total(clauses);
  const annexTotals = total(annex);
  const combined = total(keys);

  // Table 1: COMBINED OVERVIEW
  const t1Rows = [
    bannerRow("COMBINED OVERVIEW  |  Full Internal Audit Summary", "283593"),
    headerRow(["Category", ...columns, "Compliance%"]),
    dataRow("Clause 4–10", clauseTotals, "E8EAF6", { text: percent(clauseTotals), fill: "E8EAF6", fg: "000000", bold: false, align: "center" }),
    dataRow("Annex A", annexTotals, "FFFFFF", { text: percent(annexTotals), fill: "FFFFFF", fg: "000000", bold: false, align: "center" }),
    `<w:tr><w:trPr><w:cantSplit/></w:trPr>${
      ["GRAND TOTAL", ...combined, percent(combined)].map((val, i) =>
        makeCell({ text: val, width: widths[i], fill: "1A237E", fg: "FFFFFF", bold: true, align: i ? "center" : "left", sz: 16 })
      ).join("")
    }</w:tr>`
  ];

  // Table 2: 4-Pill KPI Summary Bar + Subtitle
  const kpiRow = `<w:tr><w:trPr><w:cantSplit/></w:trPr>${[
    makeCell({ text: `✓  COMPLY = ${combined[1]}  (${pctNum(combined[1], combined[0])}%)`, width: widths[0] + widths[1], span: 2, fill: "1B5E20", fg: "FFFFFF", bold: true, align: "center", sz: 16 }),
    makeCell({ text: `◉  OFI = ${combined[2]}  (${pctNum(combined[2], combined[0])}%)`, width: widths[2] + widths[3], span: 2, fill: "1565C0", fg: "FFFFFF", bold: true, align: "center", sz: 16 }),
    makeCell({ text: `⚠  NC-Minor = ${combined[3]}  (${pctNum(combined[3], combined[0])}%)`, width: widths[4] + widths[5], span: 2, fill: "E65100", fg: "FFFFFF", bold: true, align: "center", sz: 16 }),
    makeCell({ text: `✗  NC-Major = ${combined[4]}`, width: widths[6], span: 1, fill: combined[4] > 0 ? "C62828" : "4CAF50", fg: "FFFFFF", bold: true, align: "center", sz: 16 })
  ].join("")}</w:tr>`;
  const kpiSubRow = `<w:tr><w:trPr><w:cantSplit/></w:trPr>${makeCell({
    text: `Total: ${combined[0]} items assessed  (${clauseTotals[0]} Clause 4–10 + ${annexTotals[0]} Annex A)  |  Overall Compliance: ${percent(combined)}`,
    width: 8400, span: 7, fill: "FFFFFF", fg: "455A64", bold: false, italic: true, align: "center", sz: 15
  })}</w:tr>`;

  const buildSectionTable = (title, colLabel, list, useDot) => {
    const tRows = [
      bannerRow(`AUDIT FINDINGS OVERVIEW  |  ${title}`, "37474F"),
      headerRow([colLabel, ...columns, "Status"])
    ];
    list.forEach((k, idx) => {
      const v = groups.get(k);
      const zebraBg = idx % 2 === 0 ? "E8EAF6" : "FFFFFF";
      const [status, statusBg] = v[4] ? ["✗ NC-Major", "C62828"]
        : v[3] ? [v[2] ? "⚠ OFI + NC" : "⚠ NC-Minor", "F57F17"]
        : v[2] ? ["◉ OFI", "1565C0"]
        : (v[0] > 0 && v[0] === v[1]) ? ["✓ Fully Comply", "2E7D32"]
        : ["Review / N/A", "546E7A"];
      const rowLabel = useDot ? `${k}. ${labels[k]}` : `${k} ${labels[k]}`;
      tRows.push(dataRow(rowLabel, v, zebraBg, { text: status, fill: statusBg, fg: "FFFFFF", bold: true, align: "center" }));
    });
    return makeTable(tRows);
  };

  const blocks = [
    makeTable(t1Rows),
    makeTable([kpiRow, kpiSubRow], noBorderXml),
    ...(clauses.length ? [buildSectionTable("Clause 4–10 by Section", "Section", clauses, true)] : []),
    ...(annex.length ? [buildSectionTable("Annex A by Domain", "Domain", annex, false)] : [])
  ];

  const spacerXml = '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:pPr><w:spacing w:before="80" w:after="40"/></w:pPr></w:p>';
  blocks.forEach((tbl, idx) => {
    if (idx > 0) {
      const spacer = parse(spacerXml);
      anchor.parentNode.insertBefore(doc.importNode(spacer.documentElement, true), anchor);
    }
    anchor.parentNode.insertBefore(doc.importNode(tbl.documentElement, true), anchor);
  });
  remove(anchor);
}

function applyLogo(doc,zip,logo) {
  const png=logo ? Buffer.from(logo,"base64") : fs.readFileSync(new URL("./iaclose-ecq.png",import.meta.url));
  for (const drawing of all(doc,"drawing")) {
    const id=drawing.getElementsByTagName("a:blip")[0]?.getAttribute("r:embed");
    if (!["rId13","rId14"].includes(id)) continue;
    const box=drawing.getElementsByTagName("wp:extent")[0];
    const width=png.readUInt32BE(16), height=png.readUInt32BE(20);
    const ratio=Math.min(Number(box.getAttribute("cx"))/width, Number(box.getAttribute("cy"))/height);
    for (const extent of [box,...Array.from(drawing.getElementsByTagName("a:ext")).filter(e=>e.hasAttribute("cx"))]) {
      extent.setAttribute("cx",String(Math.round(width*ratio)));
      extent.setAttribute("cy",String(Math.round(height*ratio)));
    }
    zip.file(id==="rId13"?"word/media/image3.png":"word/media/image4.png",png);
  }
}

export async function exportReportTemplate(markdown,project) {
  const zip = await JSZip.loadAsync(fs.readFileSync(source));
  const doc = parse(await zip.file("word/document.xml").async("string"));
  const p = all(doc,"p"), tables = all(doc,"tbl");
  if (p.length !== 437 || tables.length !== 4 || text(p[42]).trim() !== "Introduction")
    throw new Error("The Audit Report template layout has changed.");
  const {fields,findings,summary,conclusion,extra} = reportData(markdown);
  const get = key=>fields.get(key) || pending;
  const company = fields.get("organization") || project.client || pending;
  const dates = get("audit dates");

  const objective = get("project-specific audit objectives");
  const scope = get("assessment scope");
  const team = get("audit team");
  const values = {
    43:[company, get("business activity")].join(" — "),
    44:company+" — "+get("organization background"),
    68:company+".",157:team,
    187:scope,188:company,189:"Address: "+get("locations"),193:get("audit plan reference"),
    198:objective,199:scope,200:get("certification cycle"),203:get("audit duration")+".",
    205:team,307:scope,308:company,309:"Address: "+get("locations"),
    313:"“"+(project.checklistReference || get("source"))+"”",
    424:summary.find(s=>s.startsWith("Internal audit summary — "))?.slice("Internal audit summary — ".length) || pending,
    430:conclusion.join(" ")
  };
  for (const [index,value] of Object.entries(values)) write(p[index],value);
  workingGroup(p.slice(160,165),project.workingGroup);
  for (const index of [425,426,427,431]) remove(p[index]);
  const agenda = get("audit schedule and detailed agenda");
  const schedule = all(tables[0],"tr");
  fillRow(schedule[0],[dates]);
  fillRow(schedule[2],[dates,agenda,get("auditee names and roles"),get("audit methods and activities performed")]);
  schedule.slice(3).forEach(remove);
  remove(tables[1]);
  remove(tables[2]);
  const [head,...samples] = all(tables[3],"tr");
  samples.forEach(remove);
  const entries = findings.map(f=>[f.control,f.grade,f.details.join(" · "),["Risk",f.risk || pending,"Impact",f.impact || pending]]);
  if (!entries.length) entries.push([pending,pending,extra.join(" ") || get("audit finding"),pending]);
  for (const [index,entry] of entries.entries()) {
    const row = samples[0].cloneNode(true);
    fillRow(row,[String(index+1),...entry]);
    head.parentNode.appendChild(row);
  }
  await updateCharts(zip,summary,p[318]);
  // The dashboard screenshot is in a yellow run. Preserve the unmarked cover artwork.
  applyLogo(doc,zip,project.clientLogo);
  insertOverview(doc,p[319],summary);
  zip.remove("word/media/image9.png");
  const relPath = "word/_rels/document.xml.rels";
  const rels = parse(await zip.file(relPath).async("string"));
  for (const rel of Array.from(rels.getElementsByTagName("Relationship"))) {
    if (rel.getAttribute("Target")==="media/image9.png") remove(rel);
  }
  zip.file(relPath,serialize(rels));
  zip.file("word/document.xml",serialize(doc));
  return zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
}

const REPORT_SECTION_ORDER = [
  "Introduction",
  "1 Objective",
  "2 Guidelines and methodologies",
  "3 Audit analysis plan",
  "4 Audit findings",
  "5 Summary",
  "6 Conclusion"
];

function matchTemplateSectionHeading(line) {
  const clean = String(line || "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  if (/^introduction$/i.test(clean)) return "Introduction";
  if (/^1\.?\s*objective$/i.test(clean)) return "1 Objective";
  if (/^2\.?\s*guidelines(\s+and\s+methodologies)?$/i.test(clean)) return "2 Guidelines and methodologies";
  if (/^3\.?\s*audit\s+analysis\s+plan$/i.test(clean)) return "3 Audit analysis plan";
  if (/^4\.?\s*(assessment\s+results|audit\s+findings)$/i.test(clean)) return "4 Audit findings";
  if (/^5\.?\s*summary$/i.test(clean)) return "5 Summary";
  if (/^6\.?\s*conclusion$|^conclusion$/i.test(clean)) return "6 Conclusion";
  return null;
}

function normalizeImpactCell(raw) {
  const clean = escapeMdCell(raw);
  const m = clean.match(/^Risk\s*(?:·|:|—)\s*(.+?)\s*(?:·|\|)\s*Impact\s*(?:·|:|—)\s*(.+)$/i);
  if (m) return `Risk: ${m[1].trim()} · Impact: ${m[2].trim()}`;
  return clean;
}

function isTemplateBoilerplate(line) {
  return /^(this isms manual establishes|isms:\s*information security|a[5-8]:\s*|scope of assessment|assessment results:\s*information security|following the development of|from the risk assessment|the number of requirements|this audit report covers|the internal audit aims|deliver actionable findings|refer to "a set of|in this category are focused)/i.test(line);
}

function escapeMdCell(value) {
  return String(value ?? "").replace(/\r?\n+/g, " ").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
}

export async function parseAuditReportDocx(buffer, fallbackTitle = "Imported Audit Report") {
  const zip = await JSZip.loadAsync(buffer);
  const docFile = zip.file("word/document.xml");
  if (!docFile) {
    throw new Error("The uploaded .docx file does not contain word/document.xml.");
  }
  return parseAuditReportDocumentXml(await docFile.async("string"), fallbackTitle);
}

export function parseAuditReportDocumentXml(docXml, fallbackTitle = "Imported Audit Report") {
  if (!String(docXml || "").trim()) {
    throw new Error("The uploaded .docx file does not contain word/document.xml.");
  }
  const doc = parse(docXml);
  const body = doc.getElementsByTagName("w:body")[0];
  if (!body) {
    throw new Error("The uploaded .docx file has an empty document body.");
  }

  const cleanCell = cell =>
    all(cell, "p")
      .map(p => text(p).replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" · ");

  const tableRows = tbl =>
    all(tbl, "tr").map(tr => all(tr, "tc").map(cleanCell));

  const children = Array.from(body.childNodes).filter(
    n => n.nodeName === "w:p" || n.nodeName === "w:tbl"
  );

  // Detect template-aligned Internal Audit Report
  let hasFindingsTable = false;
  let headingHits = 0;
  for (const node of children) {
    if (node.nodeName === "w:p") {
      if (matchTemplateSectionHeading(text(node))) headingHits++;
    } else if (node.nodeName === "w:tbl") {
      const rows = tableRows(node);
      const hdr = (rows[0] || []).map(c => c.toLowerCase());
      if (hdr.length >= 4 && hdr.some(c => c.includes("clause")) && hdr.some(c => c.includes("finding") || c.includes("result"))) {
        hasFindingsTable = true;
      }
    }
  }

  if (headingHits >= 3 || hasFindingsTable) {
    const sections = new Map(REPORT_SECTION_ORDER.map(name => [name, []]));
    let current = "";
    let title = fallbackTitle;
    let seenIntroOrg = false;
    let seenIntroBg = false;
    let seenObjective = false;
    let seenPlanSubheading = "";
    let pendingInternalSummary = false;
    const dashboardClauseGroups = new Map();
    const dashboardAnnexGroups = new Map();

    const addLine = (sec, line) => {
      if (!sec || !line) return;
      const list = sections.get(sec);
      if (list && !list.includes(line)) list.push(line);
    };

    for (const node of children) {
      if (node.nodeName === "w:p") {
        const line = text(node).replace(/\s+/g, " ").trim();
        if (!line) continue;
        if (/^internal audit summary$/i.test(line)) {
          pendingInternalSummary = true;
          continue;
        }
        if (pendingInternalSummary) {
          addLine("5 Summary", `Internal audit summary — ${line}`);
          pendingInternalSummary = false;
          continue;
        }
        const matchedHeading = matchTemplateSectionHeading(line);
        if (matchedHeading) {
          current = matchedHeading;
          seenPlanSubheading = "";
          continue;
        }
        if (current === "Introduction") {
          if (!seenIntroOrg && line.includes("—")) {
            const [rawOrg, ...rest] = line.split(/\s+—\s+/);
            const org = rawOrg.replace(/^driven by a customer-centric mindset,\s*/i, "").trim();
            if (org && !org.includes("[TO BE CONFIRMED]")) title = `Internal Audit Report — ${org}`;
            addLine("Introduction", `Organization — ${org}`);
            if (rest.length) addLine("Introduction", `Business activity — ${rest.join(" — ").trim()}`);
            seenIntroOrg = true;
          } else if (!seenIntroBg && line.includes("—")) {
            const [, ...rest] = line.split(/\s+—\s+/);
            if (rest.length) addLine("Introduction", `Organization background — ${rest.join(" — ").trim()}`);
            seenIntroBg = true;
          } else if (/^the purpose of this report/i.test(line)) {
            const m = line.match(/for\s+(.+?)\.?$/i);
            if (m && !seenIntroOrg) addLine("Introduction", `Organization — ${m[1].trim()}`);
          } else if (/^.+?\s*(?:—|:)\s+.+$/.test(line) && !isTemplateBoilerplate(line)) {
            addLine("Introduction", line);
          }
          continue;
        }
        if (current === "1 Objective") {
          if (!seenObjective && !isTemplateBoilerplate(line)) {
            addLine("1 Objective", line.includes("—") ? line : `Project-specific audit objectives — ${line}`);
            seenObjective = true;
          }
          continue;
        }
        if (current === "2 Guidelines and methodologies") {
          const auditTeamM = line.match(/^audit team:\s*(.+)$/i);
          if (auditTeamM) {
            addLine("3 Audit analysis plan", `Audit team — ${auditTeamM[1].trim()}`);
          } else if (!isTemplateBoilerplate(line)) {
            if (/^the assessment criteria/i.test(line)) {
              const crit = line.replace(/^the assessment criteria(?:\s+are\s+based\s+on)?\s*/i, "").replace(/\.$/, "").trim();
              if (crit) addLine("2 Guidelines and methodologies", `Assessment criteria — ${crit}`);
            } else if (/^the audit methodology/i.test(line)) {
              addLine("2 Guidelines and methodologies", `Audit methods and activities performed — ${line}`);
            } else if (/^.+?\s*(?:—|:)\s+.+$/.test(line)) {
              addLine("2 Guidelines and methodologies", line);
            }
          }
          continue;
        }
        if (current === "3 Audit analysis plan") {
          if (/^assessment scope$/i.test(line)) { seenPlanSubheading = "scope"; continue; }
          if (/^audit plan reference$/i.test(line)) { seenPlanSubheading = "planref"; continue; }
          if (/^audit objectives$/i.test(line)) { seenPlanSubheading = "objectives"; continue; }
          if (/^certification cycle$/i.test(line)) { seenPlanSubheading = "cycle"; continue; }
          if (/^audit duration$/i.test(line)) { seenPlanSubheading = "duration"; continue; }
          if (/^audit team$/i.test(line)) { seenPlanSubheading = "team"; continue; }
          if (/^working group$/i.test(line)) { seenPlanSubheading = "wg"; continue; }

          if (seenPlanSubheading === "scope") {
            if (/^address:\s*/i.test(line)) addLine("3 Audit analysis plan", `Locations — ${line.replace(/^address:\s*/i, "").trim()}`);
            else if (!isTemplateBoilerplate(line) && !sections.get("3 Audit analysis plan").some(l => l.startsWith("Assessment scope —"))) {
              addLine("3 Audit analysis plan", `Assessment scope — ${line}`);
            }
          } else if (seenPlanSubheading === "planref") {
            addLine("3 Audit analysis plan", `Audit Plan reference — ${line}`);
            seenPlanSubheading = "";
          } else if (seenPlanSubheading === "cycle") {
            addLine("3 Audit analysis plan", `Certification cycle — ${line}`);
            seenPlanSubheading = "";
          } else if (seenPlanSubheading === "duration") {
            addLine("3 Audit analysis plan", `Audit duration — ${line.replace(/\.$/, "")}`);
            seenPlanSubheading = "";
          } else if (seenPlanSubheading === "team") {
            addLine("3 Audit analysis plan", `Audit team — ${line}`);
            seenPlanSubheading = "";
          } else if (/^.+?\s*(?:—|:)\s+.+$/.test(line) && !isTemplateBoilerplate(line)) {
            addLine("3 Audit analysis plan", line);
          }
          continue;
        }
        if (current === "4 Audit findings") {
          const refM = line.match(/please refer to\s+[“"](.+?)[”"]/i);
          if (refM) addLine("2 Guidelines and methodologies", `Source — ${refM[1].trim()}`);
          continue;
        }
        if (current === "5 Summary") {
          if (/^.+?\s*(?:—|:)\s+.+$/.test(line) && !isTemplateBoilerplate(line)) {
            addLine("5 Summary", line);
          }
          continue;
        }
        if (current === "6 Conclusion") {
          addLine("6 Conclusion", line);
        }
      } else if (node.nodeName === "w:tbl") {
        const rows = tableRows(node);
        if (!rows.length) continue;
        const headerLower = (rows[0] || []).map(c => c.toLowerCase());

        // Schedule table (under 3 Audit analysis plan)
        if (current === "3 Audit analysis plan" && rows.length >= 2 && rows.some(r => r.some(c => /schedule|agenda/i.test(c)))) {
          const dataRow = rows.find(r =>
            r.length >= 4 &&
            !/^time$/i.test(r[0] || "") &&
            !/schedule\s*&?\s*agenda|topics/i.test(r[1] || "")
          );
          if (dataRow) {
            if (dataRow[0]) addLine("3 Audit analysis plan", `Audit dates — ${dataRow[0]}`);
            if (dataRow[1]) addLine("3 Audit analysis plan", `Audit schedule and detailed agenda — ${dataRow[1]}`);
            if (dataRow[2]) addLine("3 Audit analysis plan", `Auditee names and roles — ${dataRow[2]}`);
            if (dataRow[3]) addLine("3 Audit analysis plan", `Audit methods and activities performed — ${dataRow[3]}`);
          }
          continue;
        }

        // Dashboard Overview tables (handles both 4-table layout and legacy single-table layout)
        let tableMode = "";
        for (const r of rows) {
          const c0 = String(r[0] || "").trim();
          const c0Lower = c0.toLowerCase();
          if (c0Lower.includes("clause 4") && c0Lower.includes("by section")) {
            tableMode = "clause";
            continue;
          }
          if (c0Lower.includes("annex a") && c0Lower.includes("by domain")) {
            tableMode = "annex";
            continue;
          }
          if (tableMode === "clause") {
            const m = c0.match(/^(\d+)\.?\s+/);
            const nums = r.slice(1, 6).map(Number);
            if (m && nums.length === 5 && nums.every(Number.isSafeInteger)) {
              dashboardClauseGroups.set(m[1], nums);
            }
          } else if (tableMode === "annex") {
            const m = c0.match(/^(A\d+)\.?\s+/i);
            const nums = r.slice(1, 6).map(Number);
            if (m && nums.length === 5 && nums.every(Number.isSafeInteger)) {
              dashboardAnnexGroups.set(m[1].toUpperCase(), nums);
            }
          }
        }
        if (tableMode) continue;

        // 5-column Findings table
        if (headerLower.length >= 4 && headerLower.some(c => c.includes("clause")) && headerLower.some(c => c.includes("finding") || c.includes("result"))) {
          const tableLines = [
            "| No | Clause ISMS/Annex A | Result | Findings / Objective Evidence | Impact |",
            "| --- | --- | --- | --- | --- |"
          ];
          const dataRows = rows.slice(1).filter(r => r.some(Boolean));
          dataRows.forEach((r, idx) => {
            const no = escapeMdCell(r[0] || String(idx + 1));
            const clause = escapeMdCell(r[1] || "");
            const result = escapeMdCell(r[2] || "");
            const evidence = escapeMdCell(r[3] || "");
            const impact = normalizeImpactCell(r[4] || "");
            if (clause || evidence) {
              tableLines.push(`| ${no} | ${clause} | ${result} | ${evidence} | ${impact} |`);
            }
          });
          if (tableLines.length > 2) {
            sections.get("4 Audit findings").push(tableLines.join("\n"));
          }
        }
      }
    }

    if (dashboardClauseGroups.size || dashboardAnnexGroups.size) {
      const sumGroup = map => Array.from(map.values()).reduce(
        (acc, vals) => [acc[0] + vals[1], acc[1] + vals[2], acc[2] + vals[3], acc[3] + vals[4]],
        [0, 0, 0, 0]
      );
      const summaryLines = [];
      if (dashboardClauseGroups.size) {
        summaryLines.push(`- Clauses results (C / OFI / Minor NC / Major NC) — ${sumGroup(dashboardClauseGroups).join(" / ")}`);
      }
      if (dashboardAnnexGroups.size) {
        summaryLines.push(`- Annex A results (C / OFI / Minor NC / Major NC) — ${sumGroup(dashboardAnnexGroups).join(" / ")}`);
      }
      for (const [k, vals] of dashboardClauseGroups.entries()) {
        summaryLines.push(`- Section ${k} — ${vals.join(" / ")}`);
      }
      for (const [k, vals] of dashboardAnnexGroups.entries()) {
        summaryLines.push(`- Section ${k} — ${vals.join(" / ")}`);
      }
      const existingSummary = sections.get("5 Summary");
      sections.set("5 Summary", [...summaryLines, ...existingSummary]);
    }

    const mdBlocks = [];
    for (const name of REPORT_SECTION_ORDER) {
      const bodyLines = sections.get(name) || [];
      if (!bodyLines.length) continue;
      mdBlocks.push(`## ${name}\n${bodyLines.join("\n")}`);
    }
    if (mdBlocks.length) {
      return { title, contentMarkdown: mdBlocks.join("\n\n") };
    }
  }

  // Generic .docx fallback
  const mdOut = [];
  let hasHeading = false;
  for (const node of children) {
    if (node.nodeName === "w:p") {
      const line = text(node).replace(/\s+/g, " ").trim();
      if (!line) continue;
      const pStyle = node.getElementsByTagName("w:pStyle")[0]?.getAttribute("w:val") || "";
      if (/^(Heading[123]|Title)$/i.test(pStyle)) {
        mdOut.push(`## ${line}`);
        hasHeading = true;
      } else {
        mdOut.push(line);
      }
    } else if (node.nodeName === "w:tbl") {
      const rows = tableRows(node).filter(r => r.some(Boolean));
      if (!rows.length) continue;
      const colCount = Math.max(...rows.map(r => r.length));
      const pad = r => Array.from({ length: colCount }, (_, i) => escapeMdCell(r[i] || ""));
      const hdr = pad(rows[0]);
      const sep = hdr.map(() => "---");
      mdOut.push([
        `| ${hdr.join(" | ")} |`,
        `| ${sep.join(" | ")} |`,
        ...rows.slice(1).map(r => `| ${pad(r).join(" | ")} |`)
      ].join("\n"));
    }
  }
  const contentMarkdown = mdOut.join("\n\n").trim();
  if (!contentMarkdown) {
    throw new Error("No readable text or tables were found in the uploaded .docx file.");
  }
  return {
    title: fallbackTitle,
    contentMarkdown: hasHeading ? contentMarkdown : `## Imported Audit Report\n\n${contentMarkdown}`
  };
}

export function mergeAuditReportMarkdown(importedMarkdown = "", existingMarkdown = "") {
  const existing = String(existingMarkdown || "").trim();
  const imported = String(importedMarkdown || "").trim();
  if (!existing) return imported;
  if (!imported) return existing;

  const splitSections = md => {
    const map = new Map();
    const order = [];
    let title = "";
    let lines = [];
    const flush = () => {
      if (!title && !lines.length) return;
      const key = title || "Overview";
      if (!map.has(key)) order.push(key);
      map.set(key, lines.join("\n").trim());
    };
    for (const raw of md.split(/\r?\n/)) {
      const m = raw.trim().match(/^##\s+(.+)$/);
      if (m) {
        flush();
        title = m[1].trim();
        lines = [];
      } else {
        lines.push(raw);
      }
    }
    flush();
    return { order, map };
  };

  const imp = splitSections(imported);
  const ext = splitSections(existing);
  const allTitles = [...ext.order];
  for (const t of imp.order) {
    if (!allTitles.includes(t)) allTitles.push(t);
  }

  const parseKv = body => {
    const kvs = new Map();
    const other = [];
    for (const raw of String(body || "").split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const clean = line.replace(/^[-*]\s+/, "");
      const m = clean.match(/^(.+?)\s*(?:—|:)\s+(.+)$/);
      if (m && !line.startsWith("|")) {
        kvs.set(m[1].trim().toLowerCase(), { raw: line, key: m[1].trim(), value: m[2].trim() });
      } else {
        other.push(line);
      }
    }
    return { kvs, other };
  };

  const out = [];
  for (const title of allTitles) {
    const impBody = imp.map.get(title);
    const extBody = ext.map.get(title);
    if (!impBody) {
      out.push(`## ${title}\n${extBody}`);
      continue;
    }
    if (!extBody || /finding|conclusion/i.test(title)) {
      out.push(`## ${title}\n${impBody}`);
      continue;
    }
    if (/summary/i.test(title)) {
      const impParsed = parseKv(impBody);
      const extParsed = parseKv(extBody);
      const impHasMetrics = [...impParsed.kvs.keys()].some(k => /^(clauses results|annex a results|section a?\d+)$/i.test(k));
      const mergedLines = [];
      if (!impHasMetrics) {
        for (const [k, entry] of extParsed.kvs.entries()) {
          if (/^(clauses results|annex a results|section a?\d+|comply|ofi|minor nc|major nc|needs review|unassessed|controls awaiting review)$/i.test(k)) {
            mergedLines.push(entry.raw);
          }
        }
      }
      for (const entry of impParsed.kvs.values()) {
        if (entry.value === pending) {
          const fallback = extParsed.kvs.get(entry.key.toLowerCase());
          mergedLines.push(fallback && fallback.value !== pending ? fallback.raw : entry.raw);
        } else {
          mergedLines.push(entry.raw);
        }
      }
      for (const [k, entry] of extParsed.kvs.entries()) {
        if (!impParsed.kvs.has(k) && !mergedLines.includes(entry.raw)) {
          mergedLines.push(entry.raw);
        }
      }
      for (const line of impParsed.other) mergedLines.push(line);
      out.push(`## ${title}\n${mergedLines.join("\n")}`);
      continue;
    }
    // Key-value sections (Introduction, Objective, Guidelines, Audit analysis plan)
    const impParsed = parseKv(impBody);
    const extParsed = parseKv(extBody);
    const mergedLines = [];
    const seenKeys = new Set();
    for (const [k, entry] of extParsed.kvs.entries()) {
      const impEntry = impParsed.kvs.get(k);
      if (impEntry && impEntry.value && impEntry.value !== pending) {
        mergedLines.push(impEntry.raw);
      } else {
        mergedLines.push(entry.raw);
      }
      seenKeys.add(k);
    }
    for (const [k, entry] of impParsed.kvs.entries()) {
      if (!seenKeys.has(k)) mergedLines.push(entry.raw);
    }
    for (const line of impParsed.other.length ? impParsed.other : extParsed.other) {
      mergedLines.push(line);
    }
    out.push(`## ${title}\n${mergedLines.join("\n")}`);
  }
  return out.join("\n\n");
}
