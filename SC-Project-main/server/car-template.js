import fs from "node:fs/promises";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { assessmentResult } from "../shared/assessment-result.js";
import { chat as defaultChat } from "./llm/index.js";
import { resolveWorkspaceTemplate } from "./template-paths.js";

const SHEET_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const parser = new DOMParser();
const serializer = new XMLSerializer();

const FILE9_TEMPLATE = "9. ISMS-2026-IA - Corrective Action Request (CAR) form.xlsx";

const CATEGORY_RANK = { nc_major: 0, nc_minor: 1, ofi: 2 };
const CATEGORY_LABEL = {
  nc_major: "NC-major",
  nc_minor: "NC-minor",
  ofi: "Opportunity For Improvement"
};

function sanitizeSheetName(name, fallback = "CAR-IA001") {
  const cleaned = String(name || fallback).replace(/[\\/*?:[\]]/g, "-").trim().slice(0, 31);
  return cleaned || fallback;
}

function formatRequirementHeading(id, requirement = "") {
  const firstLine = String(requirement || "").split(/\r?\n/)[0].trim();
  const escapedId = String(id || "").replace(/^A\./, "(?:A\\.)?").replaceAll(".", "\\.");
  const cleanTitle = firstLine
    ? firstLine.replace(new RegExp(`^${escapedId}\\s*[-—:.]?\\s*`, "i"), "").trim()
    : "";
  const prefix = String(id || "").startsWith("A.") ? `Annex A ${String(id).slice(2)}` : `Clause ${id}`;
  return cleanTitle ? `${prefix} — ${cleanTitle}` : prefix;
}

export function fallbackShortSummary(rawText = "") {
  const normalized = String(rawText || "")
    .replace(/^[ \t]*document reference[ \t]*:[ \t]*/gim, "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!normalized) return "[TO BE CONFIRMED]";
  const sentences = normalized.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [normalized];
  let out = "";
  for (const s of sentences.slice(0, 3)) {
    const piece = s.trim();
    if (!piece) continue;
    if (!out) {
      out = piece;
    } else if ((out + " " + piece).length <= 320) {
      out += " " + piece;
    } else {
      break;
    }
  }
  if (out.length > 340) out = out.slice(0, 337).replace(/\s+\S*$/, "") + "...";
  return out || normalized.slice(0, 320);
}

function normalizeClassificationLabel(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw.includes("major")) return "NC-major";
  if (raw.includes("minor")) return "NC-minor";
  if (raw.includes("ofi") || raw.includes("opportunity") || raw.includes("improvement")) {
    return "Opportunity For Improvement";
  }
  return "NC-minor";
}

function parseIssueDateParts(issueDate) {
  const raw = String(issueDate || "").trim();
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  const dmy = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) return { day: Number(dmy[1]), month: Number(dmy[2]), year: Number(dmy[3]) };
  const now = new Date();
  return { day: now.getUTCDate(), month: now.getUTCMonth() + 1, year: now.getUTCFullYear() };
}

function formatMonthYear(date = new Date()) {
  return date.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function buildCarWorkbookData(project, assessment, runs = [], options = {}) {
  const { findings = [], plan = null, team = [], user = null, dossier = null, timeline = null, interviewees = {} } = options;
  const now = new Date();
  const year = now.getUTCFullYear();
  const todayIso = `${year}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
  const candidateIssueDate = String(timeline?.closingMeetingDate || timeline?.auditActivityDate || "").trim();
  const matchedIssueDate = candidateIssueDate.match(/(\d{4}-\d{2}-\d{2})/);
  const issueDate = matchedIssueDate ? matchedIssueDate[1] : todayIso;
  const issueDateObj = new Date(`${issueDate}T00:00:00Z`);
  const nextReview = new Date(Date.UTC(issueDateObj.getUTCFullYear() + 1, issueDateObj.getUTCMonth(), 1));

  const intervieweeMap = Array.isArray(interviewees)
    ? Object.fromEntries(interviewees.filter(r => r?.control_ref && r?.interviewee_name).map(r => [String(r.control_ref).trim(), String(r.interviewee_name).trim()]))
    : (interviewees && typeof interviewees === "object" ? interviewees : {});

  const lead = team.find(m => /lead/i.test(m.role_title || "")) || team[0] || null;
  const requestorName = lead?.display_name || user?.full_name || user?.username || "";
  const requestorEmail = lead?.work_email || user?.email || "";
  const requestorTel = lead?.work_phone || "";
  const dossierDepartments = Array.isArray(dossier?.engagement?.departments)
    ? dossier.engagement.departments.filter(Boolean).join(", ")
    : dossier?.engagement?.departments;
  const departments = Array.isArray(assessment?.context?.departments)
    ? assessment.context.departments.filter(Boolean).join(", ")
    : String(assessment?.context?.departments || plan?.in_scope_departments || dossierDepartments || "").trim();

  const items = [];
  if (assessment && Array.isArray(assessment.controls) && Array.isArray(runs) && runs.length) {
    const mode = assessment.processing_mode || runs.at(-1)?.processing_mode || "codex";
    const run = assessmentResult(runs, { ...assessment, processing_mode: mode }, false);
    const controls = new Map(assessment.controls.map(c => [c.id, c]));
    const failed = new Set([
      ...(run?.analysis_plan?.failed_control_ids || []),
      ...(run?.analysis_plan?.skipped_control_ids || [])
    ]);
    const collected = [];
    for (const row of run?.results || []) {
      const control = controls.get(row.control_id);
      const cat = failed.has(row.control_id) ? undefined : row.audit?.category;
      if (!control || !Object.hasOwn(CATEGORY_RANK, cat)) continue;
      const rawFinding = [
        row.rationale?.trim() || row.audit?.reason || "",
        row.audit?.requirement_gap ? `Requirement gap: ${row.audit.requirement_gap}` : ""
      ].filter(Boolean).join("\n");
      collected.push({
        rank: CATEGORY_RANK[cat],
        controlRef: control.id,
        clauseHeading: formatRequirementHeading(control.id, control.requirement),
        classification: CATEGORY_LABEL[cat],
        type: cat === "ofi" ? "Improvement" : "Corrective Action",
        department: control.department || "ISMS Team",
        rawFinding: rawFinding || "[TO BE CONFIRMED]",
        description: fallbackShortSummary(rawFinding)
      });
    }
    collected.sort((a, b) => a.rank - b.rank);
    collected.forEach((entry, idx) => {
      const num = String(idx + 1).padStart(3, "0");
      items.push({
        sheetName: `CAR-IA${num}`,
        carNo: `IA${num}/${year}`,
        controlRef: entry.controlRef,
        clauseHeading: entry.clauseHeading,
        classification: entry.classification,
        source: "Internal Audit",
        type: entry.type,
        department: entry.department,
        rawFinding: entry.rawFinding,
        description: entry.description,
        rootCause: "",
        correction: "",
        correctionDueDate: "",
        correctionOwner: intervieweeMap[entry.controlRef] || "",
        correctiveAction: "",
        caDueDate: timeline?.carDueDate || "",
        caOwner: intervieweeMap[entry.controlRef] || ""
      });
    });
  } else if (Array.isArray(findings) && findings.length) {
    findings.forEach((f, idx) => {
      const num = String(idx + 1).padStart(3, "0");
      const classification = normalizeClassificationLabel(f.classification);
      const rawFinding = [f.evidence, f.impact ? `Impact: ${f.impact}` : "", f.recommendation ? `Recommendation: ${f.recommendation}` : ""]
        .filter(Boolean).join("\n");
      items.push({
        sheetName: `CAR-IA${num}`,
        carNo: `IA${num}/${year}`,
        controlRef: f.control_ref || `IA-${num}`,
        clauseHeading: formatRequirementHeading(f.control_ref || `IA-${num}`, f.title),
        classification,
        source: "Internal Audit",
        type: classification === "Opportunity For Improvement" ? "Improvement" : "Corrective Action",
        department: f.department || "ISMS Team",
        rawFinding: rawFinding || f.title || "[TO BE CONFIRMED]",
        description: fallbackShortSummary(rawFinding || f.title),
        rootCause: "",
        correction: "",
        correctionDueDate: "",
        correctionOwner: f.owner || intervieweeMap[f.control_ref] || "",
        correctiveAction: "",
        caDueDate: f.due_date || timeline?.carDueDate || "",
        caOwner: f.owner || intervieweeMap[f.control_ref] || ""
      });
    });
  }

  return {
    version: 1,
    meta: {
      documentTitle: "Corrective Action Request Form",
      department: departments || "ISMS Team",
      documentCode: "ISMS-FM-25",
      revision: String(plan?.proposal_revision || plan?.revision || "1").trim() || "1",
      issueDate,
      effectiveDate: formatMonthYear(issueDateObj),
      nextReviewDate: formatMonthYear(nextReview),
      classification: "Internal",
      amendments: "Initial issue from Internal Audit findings",
      requestor: requestorName,
      requestorSection: "ISMS Internal Audit",
      requestorTel,
      requestorEmail,
      preparedBy: plan?.prepared_by || requestorName,
      preparedDesignation: lead?.role_title || "Lead Auditor",
      approvedBy: "",
      approvedDesignation: ""
    },
    items
  };
}

function extractJsonObject(text) {
  const cleaned = String(text || "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function summarizeCarFindingsWithAI(items = [], { chatFn = defaultChat, env = process.env, targetIndices = null } = {}) {
  if (!Array.isArray(items) || !items.length) {
    return { items: [], aiUsed: false, aiModel: null, aiWarning: "" };
  }
  const indicesToProcess = Array.isArray(targetIndices) && targetIndices.length
    ? targetIndices.filter(i => Number.isInteger(i) && i >= 0 && i < items.length)
    : items.map((_, i) => i);

  const resultItems = items.map(item => ({ ...item }));
  let aiUsed = false;
  let aiModel = null;
  const warnings = [];
  const batchSize = 1;

  const systemPrompt = [
    "You are an ISO/IEC 27001 Internal Auditor writing concise Corrective Action Request (CAR) problem descriptions.",
    "For each finding, summarize the raw audit finding into 2 clear, concise sentences (around 30 to 65 words total):",
    "1) State the specific nonconformity or observation and cite exact document/form/system names present in the source.",
    "2) State the resulting security, risk, or compliance impact.",
    "Keep the same language as the input finding (English or Thai). Never invent facts, systems, or document codes not present in the input.",
    "Return ONLY valid JSON matching: {\"items\":[{\"index\":0,\"summary\":\"...\"}]}"
  ].join("\n");

  for (let offset = 0; offset < indicesToProcess.length; offset += batchSize) {
    const batchIndices = indicesToProcess.slice(offset, offset + batchSize);
    const payload = {
      items: batchIndices.map(idx => ({
        index: idx,
        control: resultItems[idx].clauseHeading || resultItems[idx].controlRef,
        classification: resultItems[idx].classification,
        raw_finding: String(resultItems[idx].rawFinding || resultItems[idx].description || "").slice(0, 900)
      }))
    };
    try {
      const response = await chatFn({
        system: systemPrompt,
        messages: [{ role: "user", content: JSON.stringify(payload) }],
        temperature: 0.15,
        maxTokens: 350,
        env
      });
      const parsed = extractJsonObject(response?.text);
      const entries = Array.isArray(parsed?.items) ? parsed.items : [];
      let batchMatched = false;
      for (const entry of entries) {
        const idx = Number(entry?.index);
        const summary = String(entry?.summary || "").replace(/\s+/g, " ").trim();
        if (batchIndices.includes(idx) && summary) {
          resultItems[idx].description = summary.slice(0, 1200);
          batchMatched = true;
        }
      }
      if (batchMatched) {
        aiUsed = true;
        if (response?.model) aiModel = response.model;
      } else {
        warnings.push("AI returned an unexpected format; kept deterministic short summaries for some items.");
      }
    } catch (error) {
      warnings.push(error?.message || "Colab AI is unavailable; used deterministic short summaries.");
      break;
    }
  }

  for (const idx of indicesToProcess) {
    if (!String(resultItems[idx].description || "").trim()) {
      resultItems[idx].description = fallbackShortSummary(resultItems[idx].rawFinding);
    }
  }

  return {
    items: resultItems,
    aiUsed,
    aiModel,
    aiWarning: [...new Set(warnings)].join(" ")
  };
}

function getElementsByTag(parent, tag) {
  return Array.from(parent.getElementsByTagName(tag));
}

function childElements(node) {
  return Array.from(node.childNodes).filter(n => n.nodeType === 1);
}

function clearNode(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function findOrCreateCell(sheetDoc, address) {
  const rowNum = Number(address.replace(/^[A-Z]+/, ""));
  const colLetters = address.replace(/\d+$/, "");
  const sheetData = getElementsByTag(sheetDoc, "sheetData")[0];
  let rowEl = childElements(sheetData).find(r => Number(r.getAttribute("r")) === rowNum);
  if (!rowEl) {
    rowEl = sheetDoc.createElementNS(SHEET_NS, "row");
    rowEl.setAttribute("r", String(rowNum));
    const afterRow = childElements(sheetData).find(r => Number(r.getAttribute("r")) > rowNum);
    sheetData.insertBefore(rowEl, afterRow || null);
  }
  let cellEl = childElements(rowEl).find(c => c.getAttribute("r") === address);
  if (!cellEl) {
    const colRank = s => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
    cellEl = sheetDoc.createElementNS(SHEET_NS, "c");
    cellEl.setAttribute("r", address);
    const afterCell = childElements(rowEl).find(c => colRank(c.getAttribute("r").replace(/\d/g, "")) > colRank(colLetters));
    rowEl.insertBefore(cellEl, afterCell || null);
  }
  return cellEl;
}

function setCellInlineText(sheetDoc, address, value) {
  const cell = findOrCreateCell(sheetDoc, address);
  clearNode(cell);
  cell.removeAttribute("t");
  const str = String(value ?? "");
  if (!str) return;
  cell.setAttribute("t", "inlineStr");
  const is = sheetDoc.createElementNS(SHEET_NS, "is");
  const t = sheetDoc.createElementNS(SHEET_NS, "t");
  t.setAttribute("xml:space", "preserve");
  t.textContent = str;
  is.appendChild(t);
  cell.appendChild(is);
}

function setCellNumeric(sheetDoc, address, value) {
  const cell = findOrCreateCell(sheetDoc, address);
  clearNode(cell);
  cell.removeAttribute("t");
  const num = Number(value);
  if (!Number.isFinite(num)) return;
  const v = sheetDoc.createElementNS(SHEET_NS, "v");
  v.textContent = String(num);
  cell.appendChild(v);
}

function setCarDescriptionRichText(sheetDoc, address, heading, body) {
  const cell = findOrCreateCell(sheetDoc, address);
  clearNode(cell);
  cell.setAttribute("t", "inlineStr");
  const is = sheetDoc.createElementNS(SHEET_NS, "is");

  const appendRun = (text, bold) => {
    const r = sheetDoc.createElementNS(SHEET_NS, "r");
    const rPr = sheetDoc.createElementNS(SHEET_NS, "rPr");
    if (bold) rPr.appendChild(sheetDoc.createElementNS(SHEET_NS, "b"));
    const sz = sheetDoc.createElementNS(SHEET_NS, "sz");
    sz.setAttribute("val", "12");
    rPr.appendChild(sz);
    const rFont = sheetDoc.createElementNS(SHEET_NS, "rFont");
    rFont.setAttribute("val", "Cordia New");
    rPr.appendChild(rFont);
    const family = sheetDoc.createElementNS(SHEET_NS, "family");
    family.setAttribute("val", "2");
    rPr.appendChild(family);
    r.appendChild(rPr);
    const t = sheetDoc.createElementNS(SHEET_NS, "t");
    t.setAttribute("xml:space", "preserve");
    t.textContent = text;
    r.appendChild(t);
    is.appendChild(r);
  };

  const cleanHeading = String(heading || "").trim();
  const cleanBody = String(body || "").trim();
  if (cleanHeading && cleanBody) {
    appendRun(`${cleanHeading}\n`, true);
    appendRun(cleanBody, false);
  } else {
    appendRun(cleanHeading || cleanBody, Boolean(cleanHeading));
  }
  cell.appendChild(is);
}

function setSheetTabSelected(sheetDoc, selected) {
  const views = getElementsByTag(sheetDoc, "sheetView");
  for (const view of views) {
    if (selected) view.setAttribute("tabSelected", "1");
    else view.removeAttribute("tabSelected");
  }
}

async function exportCarFallbackWorkbook(payload, project) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SC Control Center";
  workbook.title = `CAR Form - ${project.name}`;
  const meta = payload.meta || {};
  const items = payload.items || [];
  const cover = workbook.addWorksheet("Cover");
  cover.columns = [{ width: 28 }, { width: 64 }];
  cover.addRow(["Document Title", meta.documentTitle || "Corrective Action Request Form"]);
  cover.addRow(["Department", meta.department || ""]);
  cover.addRow(["Document Code", meta.documentCode || "ISMS-FM-25"]);
  cover.addRow(["Revision", meta.revision || "1"]);
  cover.addRow(["Effective Date", meta.effectiveDate || ""]);
  cover.addRow(["Next Review", meta.nextReviewDate || ""]);
  cover.addRow(["Classification", meta.classification || "Internal"]);

  const rev = workbook.addWorksheet("Revision History");
  rev.addRow(["Rev. No.", "Revision Date", "Effective Date", "Next Review Date", "Description of Amendments"]);
  rev.addRow([meta.revision || "1", meta.issueDate || "", meta.effectiveDate || "", meta.nextReviewDate || "", meta.amendments || "Initial issue"]);

  items.forEach((item, idx) => {
    const sheet = workbook.addWorksheet(sanitizeSheetName(item.sheetName, `CAR-IA${String(idx + 1).padStart(3, "0")}`));
    sheet.columns = [{ width: 32 }, { width: 88 }];
    sheet.addRow(["CAR No.", item.carNo || ""]);
    sheet.addRow(["Requestor", meta.requestor || ""]);
    sheet.addRow(["Section", meta.requestorSection || "ISMS Internal Audit"]);
    sheet.addRow(["Concerned Departments", item.department || ""]);
    sheet.addRow(["Classification", item.classification || ""]);
    sheet.addRow(["Type", item.type || "Corrective Action"]);
    sheet.addRow(["Description of Problem", `${item.clauseHeading || ""}\n${item.description || ""}`.trim()]);
    sheet.addRow(["Root Cause Analysis", item.rootCause || ""]);
    sheet.addRow(["Correction", item.correction || ""]);
    sheet.addRow(["Planned Implementation Date", item.correctionDueDate || ""]);
    sheet.addRow(["Responsible Person", item.correctionOwner || ""]);
    sheet.addRow(["Corrective Action", item.correctiveAction || ""]);
    sheet.addRow(["CA Planned Date", item.caDueDate || ""]);
    sheet.addRow(["CA Responsible Person", item.caOwner || ""]);
    sheet.eachRow(row => { row.alignment = { vertical: "top", wrapText: true }; });
  });
  return workbook.xlsx.writeBuffer();
}

export async function exportCarWorkbookTemplate(payload, project) {
  const templatePath = resolveWorkspaceTemplate(FILE9_TEMPLATE);
  let templateBytes;
  try {
    templateBytes = await fs.readFile(templatePath);
  } catch {
    return exportCarFallbackWorkbook(payload, project);
  }

  const meta = payload?.meta || {};
  const rawItems = Array.isArray(payload?.items) && payload.items.length
    ? payload.items
    : [{ sheetName: "CAR-IA001", carNo: "IA001", clauseHeading: "No findings", classification: "Opportunity For Improvement", type: "Improvement", department: "ISMS Team", description: "No NC or OFI findings recorded." }];

  const seenNames = new Set(["cover", "revision history"]);
  const items = rawItems.map((item, idx) => {
    let candidate = sanitizeSheetName(item.sheetName, `CAR-IA${String(idx + 1).padStart(3, "0")}`);
    if (seenNames.has(candidate.toLowerCase())) {
      candidate = sanitizeSheetName(`CAR-IA${String(idx + 1).padStart(3, "0")}`);
    }
    seenNames.add(candidate.toLowerCase());
    return { ...item, sheetName: candidate };
  });

  const zip = await JSZip.loadAsync(templateBytes);
  const readXml = async path => parser.parseFromString(await zip.file(path).async("string"), "application/xml");
  const writeXml = (path, doc) => zip.file(path, serializer.serializeToString(doc));

  // 1. Update Cover (sheet1.xml)
  const coverDoc = await readXml("xl/worksheets/sheet1.xml");
  setSheetTabSelected(coverDoc, false);
  setCellInlineText(coverDoc, "C9", meta.documentTitle || "Corrective Action Request Form");
  setCellInlineText(coverDoc, "C10", meta.department || "");
  setCellInlineText(coverDoc, "C11", meta.documentCode || "ISMS-FM-25");
  setCellInlineText(coverDoc, "C12", meta.revision || "1");
  setCellInlineText(coverDoc, "C13", meta.effectiveDate || "");
  setCellInlineText(coverDoc, "E13", meta.nextReviewDate || "");
  setCellInlineText(coverDoc, "C14", meta.classification || "Internal");
  writeXml("xl/worksheets/sheet1.xml", coverDoc);

  // 2. Update Revision History (sheet2.xml)
  const revDoc = await readXml("xl/worksheets/sheet2.xml");
  setSheetTabSelected(revDoc, false);
  setCellInlineText(revDoc, "A5", meta.revision || "1");
  setCellInlineText(revDoc, "B5", meta.issueDate || "");
  setCellInlineText(revDoc, "C5", meta.effectiveDate || "");
  setCellInlineText(revDoc, "D5", meta.nextReviewDate || "");
  setCellInlineText(revDoc, "E5", meta.amendments || "Initial issue from Internal Audit");
  setCellInlineText(revDoc, "A15", meta.preparedBy || meta.requestor || "");
  setCellInlineText(revDoc, "B15", meta.preparedDesignation || "Lead Auditor");
  setCellInlineText(revDoc, "A19", meta.approvedBy || "");
  setCellInlineText(revDoc, "B19", meta.approvedDesignation || "");
  writeXml("xl/worksheets/sheet2.xml", revDoc);

  // 3. Clone sheet3.xml for each CAR item
  const baseCarXml = await zip.file("xl/worksheets/sheet3.xml").async("string");
  for (const filePath of Object.keys(zip.files)) {
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(filePath)) {
      const n = Number(filePath.match(/sheet(\d+)\.xml$/)[1]);
      if (n >= 3) zip.remove(filePath);
    }
    if (/^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/.test(filePath)) {
      const n = Number(filePath.match(/sheet(\d+)\.xml\.rels$/)[1]);
      if (n >= 3) zip.remove(filePath);
    }
    if (/^xl\/printerSettings\/printerSettings\d+\.bin$/.test(filePath)) {
      const n = Number(filePath.match(/printerSettings(\d+)\.bin$/)[1]);
      if (n >= 4) zip.remove(filePath);
    }
  }

  const dateParts = parseIssueDateParts(meta.issueDate);
  const sourceLabels = [
    ["C11", "Internal Audit"],
    ["C12", "External Audit"],
    ["C13", "During Operation"],
    ["C14", "Customer/Third party Complaint"],
    ["C15", "Information Security Incident"],
    ["C16", "Others"]
  ];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const sheetNum = 3 + i;
    const sheetDoc = parser.parseFromString(baseCarXml, "application/xml");
    setSheetTabSelected(sheetDoc, i === 0);

    // Strip external mailto hyperlinks so cloned sheets don't hold broken rel IDs
    for (const hl of getElementsByTag(sheetDoc, "hyperlinks")) {
      hl.parentNode?.removeChild(hl);
    }

    setCellInlineText(sheetDoc, "P3", item.carNo || `IA${String(i + 1).padStart(3, "0")}/${dateParts.year}`);
    setCellNumeric(sheetDoc, "W3", dateParts.day);
    setCellNumeric(sheetDoc, "Y3", dateParts.month);
    setCellNumeric(sheetDoc, "AA3", dateParts.year);

    setCellInlineText(sheetDoc, "D7", meta.requestor || "");
    setCellInlineText(sheetDoc, "Q7", meta.requestorSection || "ISMS Internal Audit");
    setCellInlineText(sheetDoc, "D8", meta.requestorTel || "");
    setCellInlineText(sheetDoc, "Q8", meta.requestorEmail || "");

    const activeSource = String(item.source || "Internal Audit").toLowerCase();
    for (const [addr, label] of sourceLabels) {
      setCellInlineText(sheetDoc, addr, activeSource === label.toLowerCase() ? "☑" : "☐");
    }

    const activeType = String(item.type || "").toLowerCase();
    const isImprovement = activeType.includes("improvement") || String(item.classification || "").toLowerCase().includes("ofi") || String(item.classification || "").toLowerCase().includes("opportunity");
    setCellInlineText(sheetDoc, "P11", isImprovement ? "☐" : "☑");
    setCellInlineText(sheetDoc, "P12", isImprovement ? "☑" : "☐");

    setCellInlineText(sheetDoc, "H18", item.department || "ISMS Team");
    setCellInlineText(sheetDoc, "A22", item.classification || "NC-minor");
    setCarDescriptionRichText(sheetDoc, "A23", item.clauseHeading || item.controlRef, item.description);

    setCellInlineText(sheetDoc, "A38", item.rootCause || "");
    setCellInlineText(sheetDoc, "A53", item.correction || "");
    setCellInlineText(sheetDoc, "K61", item.correctionDueDate || "");
    setCellInlineText(sheetDoc, "K62", item.correctionOwner || "");
    setCellInlineText(sheetDoc, "A63", item.correctiveAction ? `Corrective Action\n${item.correctiveAction}` : "Corrective Action");
    setCellInlineText(sheetDoc, "K69", item.caDueDate || "");
    setCellInlineText(sheetDoc, "K70", item.caOwner || "");

    writeXml(`xl/worksheets/sheet${sheetNum}.xml`, sheetDoc);
    zip.file(
      `xl/worksheets/_rels/sheet${sheetNum}.xml.rels`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/printerSettings" Target="../printerSettings/printerSettings3.bin"/>` +
      `</Relationships>`
    );
  }

  // 4. Update xl/workbook.xml
  const wbDoc = await readXml("xl/workbook.xml");
  for (const view of getElementsByTag(wbDoc, "workbookView")) {
    view.setAttribute("firstSheet", "0");
    view.setAttribute("activeTab", "2");
  }
  const sheetsEl = getElementsByTag(wbDoc, "sheets")[0];
  clearNode(sheetsEl);
  const allSheets = [
    { name: "Cover", sheetId: 2, rId: "rId1" },
    { name: "Revision History", sheetId: 3, rId: "rId2" },
    ...items.map((item, i) => ({ name: item.sheetName, sheetId: 4 + i, rId: `rId${3 + i}` }))
  ];
  for (const s of allSheets) {
    const el = wbDoc.createElementNS(SHEET_NS, "sheet");
    el.setAttribute("name", s.name);
    el.setAttribute("sheetId", String(s.sheetId));
    el.setAttributeNS(REL_NS, "r:id", s.rId);
    sheetsEl.appendChild(el);
  }

  let definedNamesEl = getElementsByTag(wbDoc, "definedNames")[0];
  if (!definedNamesEl) {
    definedNamesEl = wbDoc.createElementNS(SHEET_NS, "definedNames");
    sheetsEl.parentNode.insertBefore(definedNamesEl, sheetsEl.nextSibling);
  }
  clearNode(definedNamesEl);
  const addDefinedName = (name, localSheetId, value) => {
    const dn = wbDoc.createElementNS(SHEET_NS, "definedName");
    dn.setAttribute("name", name);
    dn.setAttribute("localSheetId", String(localSheetId));
    dn.textContent = value;
    definedNamesEl.appendChild(dn);
  };
  addDefinedName("_xlnm.Print_Area", 0, "Cover!$A$1:$F$16");
  items.forEach((item, i) => {
    const quoted = `'${item.sheetName.replace(/'/g, "''")}'`;
    addDefinedName("_xlnm.Print_Area", 2 + i, `${quoted}!$A$1:$AA$96`);
    addDefinedName("_xlnm.Print_Titles", 2 + i, `${quoted}!$1:$5`);
  });
  writeXml("xl/workbook.xml", wbDoc);

  // 5. Update xl/_rels/workbook.xml.rels
  const wbRelsDoc = await readXml("xl/_rels/workbook.xml.rels");
  const relsRoot = wbRelsDoc.documentElement;
  const nonSheetRels = childElements(relsRoot).filter(
    rel => rel.getAttribute("Type") !== "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"
  );
  clearNode(relsRoot);
  allSheets.forEach((s, idx) => {
    const rel = wbRelsDoc.createElementNS("http://schemas.openxmlformats.org/package/2006/relationships", "Relationship");
    rel.setAttribute("Id", s.rId);
    rel.setAttribute("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet");
    rel.setAttribute("Target", `worksheets/sheet${idx + 1}.xml`);
    relsRoot.appendChild(rel);
  });
  let nextRelIdx = allSheets.length + 1;
  for (const rel of nonSheetRels) {
    rel.setAttribute("Id", `rId${nextRelIdx++}`);
    relsRoot.appendChild(rel);
  }
  writeXml("xl/_rels/workbook.xml.rels", wbRelsDoc);

  // 6. Update [Content_Types].xml
  const ctDoc = await readXml("[Content_Types].xml");
  const ctRoot = ctDoc.documentElement;
  for (const ov of childElements(ctRoot)) {
    if (ov.tagName === "Override" && /^\/xl\/worksheets\/sheet\d+\.xml$/.test(ov.getAttribute("PartName") || "")) {
      ctRoot.removeChild(ov);
    }
  }
  for (let idx = 1; idx <= allSheets.length; idx++) {
    const ov = ctDoc.createElementNS(ctRoot.namespaceURI, "Override");
    ov.setAttribute("PartName", `/xl/worksheets/sheet${idx}.xml`);
    ov.setAttribute("ContentType", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml");
    ctRoot.appendChild(ov);
  }
  writeXml("[Content_Types].xml", ctDoc);

  // 7. Update docProps/app.xml if present
  if (zip.file("docProps/app.xml")) {
    const appDoc = await readXml("docProps/app.xml");
    const titlesEl = getElementsByTag(appDoc, "TitlesOfParts")[0];
    const vectorEl = titlesEl ? getElementsByTag(titlesEl, "vt:vector")[0] || childElements(titlesEl)[0] : null;
    const partNames = [
      ...allSheets.map(s => s.name),
      ...items.map(item => `'${item.sheetName.replace(/'/g, "''")}'!Print_Area`),
      "Cover!Print_Area",
      ...items.map(item => `'${item.sheetName.replace(/'/g, "''")}'!Print_Titles`)
    ];
    if (vectorEl) {
      clearNode(vectorEl);
      vectorEl.setAttribute("size", String(partNames.length));
      for (const name of partNames) {
        const lpstr = appDoc.createElementNS("http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes", "vt:lpstr");
        lpstr.textContent = name;
        vectorEl.appendChild(lpstr);
      }
    }
    const hpEl = getElementsByTag(appDoc, "HeadingPairs")[0];
    const hpVec = hpEl ? childElements(hpEl)[0] : null;
    if (hpVec) {
      const variants = childElements(hpVec);
      if (variants[1]?.firstChild) variants[1].firstChild.textContent = String(allSheets.length);
      if (variants[3]?.firstChild) variants[3].firstChild.textContent = String(items.length * 2 + 1);
    }
    writeXml("docProps/app.xml", appDoc);
  }

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
